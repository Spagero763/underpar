export interface ProgramError {
  code: number;
  name: string;
  message: string;
}

export const ERRORS: readonly ProgramError[] = [
  { code: 6000, name: "ZeroAmount", message: "Amount is zero" },
  { code: 6001, name: "ZeroPrice", message: "Price is zero" },
  { code: 6002, name: "SameMint", message: "Give mint and get mint are the same" },
  { code: 6003, name: "ExpiryInPast", message: "Expiry is not in the future" },
  { code: 6004, name: "OrderExpired", message: "Order has expired" },
  { code: 6005, name: "TransferHookSet", message: "Mint has a transfer hook program" },
  { code: 6006, name: "InterestBearingMint", message: "Mint is interest bearing, so its UI amount is not an exact ratio" },
  { code: 6007, name: "BadMultiplier", message: "Mint multiplier is not a positive normal number" },
  { code: 6008, name: "ExceedsRemaining", message: "Fill is larger than what the vault holds" },
  { code: 6009, name: "PayAboveMax", message: "Payment is above the taker's limit" },
  { code: 6010, name: "MakerUnderpaid", message: "Maker received less than the order's price" },
  { code: 6011, name: "MathOverflow", message: "Amount does not fit in the arithmetic" },
];

export function errorFromCode(code: number): ProgramError | null {
  return ERRORS.find((error) => error.code === code) ?? null;
}

/** The program's own refusal in a failed transaction's log, if that is what stopped it. */
export function errorFromLogs(logs: readonly string[] | null | undefined): ProgramError | null {
  for (const line of logs ?? []) {
    const match = /Error Number: (\d+)\./.exec(line);
    if (match) return errorFromCode(Number(match[1]));
  }
  return null;
}
