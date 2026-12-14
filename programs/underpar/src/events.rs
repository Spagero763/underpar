use anchor_lang::prelude::*;

#[event]
pub struct Placed {
    pub order: Pubkey,
    pub maker: Pubkey,
    pub give_mint: Pubkey,
    pub get_mint: Pubkey,
    pub id: u64,
    /// What reached the vault, after any transfer fee.
    pub give_amount: u64,
    pub par_bps: u32,
    pub expires_at: i64,
}

#[event]
pub struct Filled {
    pub order: Pubkey,
    pub maker: Pubkey,
    pub taker: Pubkey,
    pub give_mint: Pubkey,
    pub get_mint: Pubkey,
    /// What left the vault.
    pub give_amount: u64,
    /// What the taker sent.
    pub paid: u64,
    /// What the maker's balance rose by.
    pub received: u64,
    pub give_remaining: u64,
}

#[event]
pub struct Cancelled {
    pub order: Pubkey,
    pub maker: Pubkey,
    /// What left the vault for the maker.
    pub returned: u64,
}
