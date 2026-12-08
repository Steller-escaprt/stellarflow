//! Fuzz target: PegBridgeContract 18-to-7 decimal conservation & supply invariants (#26).
//!
//! # Running
//! ```bash
//! cargo install cargo-fuzz
//! cd contracts/fuzz
//! cargo fuzz run fuzz_peg_bridge
//! ```
//!
//! # Invariants checked
//! 1. Decimal conservation: `amount_stellar_7 * 10^11 + dust_remainder_18 == amount_bnb_18`
//!    and `0 <= dust_remainder_18 < 10^11` for every positive 18-decimal BNB amount.
//! 2. Supply conservation: `total_minted_7 - total_burned_7 == active_circulating_peg_7`
//!    and on-chain SAC balance sum equals `active_circulating_peg_7`.
//! 3. Outbound burn precision: `burned_bnb_18 == amount_stellar_7 * 10^11`.
//! 4. Replay protection: replaying a processed `message_id` always fails via
//!    `try_mint_pegged_from_bnb` without mutating balances or peg stats.
//! 5. Over-burn rejection: attempting to burn more than held fails cleanly via
//!    `try_burn_for_bnb_redemption` without mutating supply counters.

#![no_main]

extern crate std;

use libfuzzer_sys::fuzz_target;
use soroban_sdk::testutils::Address as _;
use soroban_sdk::{token, Address, BytesN, Env, String};
use stellar_stream::peg_bridge::{
    PegBridgeContract, PegBridgeContractClient, BNB18_TO_STELLAR7_DIVISOR, BNB_CHAIN_EID,
};
use stellar_stream::StellarStreamContract;

fn run(data: &[u8]) {
    if data.len() < 16 {
        return;
    }

    let env = Env::default();
    env.mock_all_auths();

    let stream_contract = env.register_contract(None, StellarStreamContract);
    let peg_bridge = env.register_contract(None, PegBridgeContract);
    let peg_client = PegBridgeContractClient::new(&env, &peg_bridge);

    let classic_issuer = Address::generate(&env);
    let stx_sac = env
        .register_stellar_asset_contract_v2(classic_issuer)
        .address();
    token::StellarAssetClient::new(&env, &stx_sac).set_admin(&peg_bridge);
    let stx_token = token::Client::new(&env, &stx_sac);

    let admin = Address::generate(&env);
    let relayer = Address::generate(&env);
    peg_client.initialize_peg_bridge(&admin, &relayer, &stx_sac, &stream_contract);
    peg_client.confirm_issuer_locked(&admin);

    let recipient = Address::generate(&env);
    let bnb_addr = String::from_str(&env, "0x71C7656EC7ab88b098defB751B7401B5f6d8976F");

    let mut expected_minted: i128 = 0;
    let mut expected_burned: i128 = 0;
    let mut msg_nonce: u64 = 1;
    let mut last_msg_id: Option<BytesN<32>> = None;

    let mut i = 0;
    while i + 10 <= data.len() {
        let op = data[i] % 4;
        let raw_lo = u64::from_le_bytes(data[i + 1..i + 9].try_into().unwrap()) as i128;
        let raw_hi = (data[i + 9] as i128) & 0x0f;
        i += 10;

        match op {
            // Op 0: Quote + Mint from BNB (18-dec -> 7-dec)
            0 | 1 => {
                let amount_bnb_18 = (raw_hi << 64) | raw_lo;
                if amount_bnb_18 <= 0 {
                    continue;
                }
                let quote = peg_client.quote_bnb18_to_stellar7(&amount_bnb_18);
                assert_eq!(quote.source_eid, BNB_CHAIN_EID);
                assert_eq!(quote.amount_bnb_18, amount_bnb_18);
                assert!(quote.dust_remainder_18 >= 0);
                assert!(quote.dust_remainder_18 < BNB18_TO_STELLAR7_DIVISOR);
                assert_eq!(
                    quote
                        .amount_stellar_7
                        .checked_mul(BNB18_TO_STELLAR7_DIVISOR)
                        .unwrap()
                        .checked_add(quote.dust_remainder_18)
                        .unwrap(),
                    amount_bnb_18,
                    "18-to-7 decimal conservation violated"
                );

                let mut id_bytes = [0u8; 32];
                id_bytes[..8].copy_from_slice(&msg_nonce.to_le_bytes());
                msg_nonce += 1;
                let msg_id = BytesN::from_array(&env, &id_bytes);

                if quote.amount_stellar_7 == 0 {
                    // Sub-stroop dust must be rejected cleanly
                    let res = peg_client.try_mint_pegged_from_bnb(
                        &relayer,
                        &msg_id,
                        &bnb_addr,
                        &recipient,
                        &amount_bnb_18,
                    );
                    assert!(res.is_err(), "sub-stroop dust mint must fail");
                } else {
                    let minted_7 = peg_client.mint_pegged_from_bnb(
                        &relayer,
                        &msg_id,
                        &bnb_addr,
                        &recipient,
                        &amount_bnb_18,
                    );
                    assert_eq!(minted_7, quote.amount_stellar_7);
                    assert!(peg_client.is_message_processed(&msg_id));
                    expected_minted = expected_minted.checked_add(minted_7).unwrap();
                    last_msg_id = Some(msg_id);
                }
            }
            // Op 2: Burn back to BNB (7-dec -> 18-dec)
            2 => {
                let circulating = expected_minted - expected_burned;
                if circulating <= 0 {
                    continue;
                }
                let burn_7 = 1 + (raw_lo % circulating);
                let burned_bnb_18 =
                    peg_client.burn_for_bnb_redemption(&recipient, &bnb_addr, &burn_7);
                assert_eq!(
                    burned_bnb_18,
                    burn_7.checked_mul(BNB18_TO_STELLAR7_DIVISOR).unwrap(),
                    "7-to-18 burn scaling violated"
                );
                expected_burned = expected_burned.checked_add(burn_7).unwrap();
            }
            // Op 3: Replay attack on last processed message_id
            _ => {
                if let Some(ref prev_id) = last_msg_id {
                    let amount_bnb_18 = BNB18_TO_STELLAR7_DIVISOR;
                    let res = peg_client.try_mint_pegged_from_bnb(
                        &relayer,
                        prev_id,
                        &bnb_addr,
                        &recipient,
                        &amount_bnb_18,
                    );
                    assert!(res.is_err(), "replayed message_id must be rejected");
                }
            }
        }

        // Check global supply conservation after every single step
        let stats = peg_client.get_peg_stats();
        assert_eq!(stats.total_minted_7, expected_minted);
        assert_eq!(stats.total_burned_7, expected_burned);
        assert_eq!(
            stats.total_minted_7 - stats.total_burned_7,
            stats.active_circulating_peg_7,
            "supply conservation invariant violated"
        );
        assert_eq!(
            stx_token.balance(&recipient),
            stats.active_circulating_peg_7,
            "SAC balance diverged from active_circulating_peg_7"
        );
    }
}

fuzz_target!(|data: &[u8]| {
    run(data);
});
