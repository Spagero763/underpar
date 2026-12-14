use anchor_lang::prelude::*;

pub const ORDER_SEED: &[u8] = b"order";
pub const VAULT_SEED: &[u8] = b"vault";

#[account]
#[derive(InitSpace)]
pub struct Order {
    pub maker: Pubkey,
    pub give_mint: Pubkey,
    pub get_mint: Pubkey,
    pub id: u64,
    /// Vault balance when the order was last touched. The vault itself decides what can be filled.
    pub give_remaining: u64,
    /// Unix time after which fills are refused, or zero for no expiry.
    pub expires_at: i64,
    pub par_bps: u32,
    pub bump: u8,
    pub vault_bump: u8,
}
