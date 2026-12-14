use anchor_lang::prelude::*;

#[error_code]
pub enum UnderparError {
    #[msg("Amount is zero")]
    ZeroAmount,
    #[msg("Price is zero")]
    ZeroPrice,
    #[msg("Give mint and get mint are the same")]
    SameMint,
    #[msg("Expiry is not in the future")]
    ExpiryInPast,
    #[msg("Order has expired")]
    OrderExpired,
    #[msg("Mint has a transfer hook program")]
    TransferHookSet,
    #[msg("Mint is interest bearing, so its UI amount is not an exact ratio")]
    InterestBearingMint,
    #[msg("Mint multiplier is not a positive normal number")]
    BadMultiplier,
    #[msg("Fill is larger than what the vault holds")]
    ExceedsRemaining,
    #[msg("Payment is above the taker's limit")]
    PayAboveMax,
    #[msg("Maker received less than the order's price")]
    MakerUnderpaid,
    #[msg("Amount does not fit in the arithmetic")]
    MathOverflow,
}
