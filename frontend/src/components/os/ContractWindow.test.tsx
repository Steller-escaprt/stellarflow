import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ContractWindow } from "./ContractWindow";
import { DEFAULT_STX_ISSUER, deriveStxSacAddress } from "../../services/stxPegBridge";

describe("ContractWindow SAC metadata", () => {
  it("renders the 1:1 BNB-Pegged STX SAC address, 7-decimal precision, and masterWeight: 0 locked-issuer badge", () => {
    render(<ContractWindow />);

    const expectedSac = deriveStxSacAddress(DEFAULT_STX_ISSUER);
    const sacEl = screen.getByTestId("stx-sac-address");
    expect(sacEl.textContent).toBe(expectedSac);

    const decimalsBadge = screen.getByTestId("sac-decimals-badge");
    expect(decimalsBadge.textContent).toContain("7 decimals");
    expect(decimalsBadge.textContent).toContain("STX");

    const lockedBadge = screen.getByTestId("locked-issuer-badge");
    expect(lockedBadge.textContent).toContain("masterWeight: 0");
    expect(lockedBadge.textContent).toContain("Locked Issuer");
  });
});
