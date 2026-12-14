#![allow(dead_code)]

use {
    anchor_lang::{
        prelude::{pubkey, Pubkey},
        solana_program::{
            clock::Clock,
            instruction::{AccountMeta, Instruction},
        },
        AccountDeserialize, AnchorDeserialize, Discriminator, InstructionData, ToAccountMetas,
    },
    anchor_spl::token_2022::spl_token_2022::{
        self as token_2022,
        error::TokenError,
        extension::{
            pausable::PausableConfig,
            scaled_ui_amount::ScaledUiAmountConfig,
            transfer_fee::{TransferFee, TransferFeeAmount, TransferFeeConfig},
            transfer_hook::TransferHook,
            BaseStateWithExtensions, Extension, ExtensionType, StateWithExtensions,
        },
        state::{Account as TokenState, Mint as MintState},
    },
    base64::Engine,
    litesvm::LiteSVM,
    num_bigint::BigInt,
    num_rational::BigRational,
    solana_message::{Message, VersionedMessage},
    solana_transaction::versioned::VersionedTransaction,
    underpar::{
        error::UnderparError,
        state::{Order, ORDER_SEED, VAULT_SEED},
    },
};

pub const SYSTEM: Pubkey = anchor_lang::solana_program::system_program::ID;
pub const TOKEN: Pubkey = anchor_spl::token::ID;
pub const TOKEN_2022: Pubkey = anchor_spl::token_2022::ID;

pub const ANTHROPIC: Pubkey = pubkey!("Pren1FvFX6J3E4kXhJuCiAD5aDmGEb7qJRncwA8Lkhw");
pub const SPACEX: Pubkey = pubkey!("PreANxuXjsy2pvisWWMNB6YaJNzr7681wJJr2rHsfTh");
pub const ANT: Pubkey = pubkey!("ANTBTZQ1EUuTxUs3tfeampxdqTWPHmwyJmcWj4xoAyNe");
pub const SPCX: Pubkey = pubkey!("SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb");
pub const MINTS: [Pubkey; 4] = [ANTHROPIC, SPACEX, ANT, SPCX];

/// 14 Dec 2026 04:15 UTC and the epoch then, when the mint accounts were read.
pub const NOW: i64 = 1_797_221_700;
pub const EPOCH: u64 = 1114;

/// When the Anthropic mint's multiplier went from 1 to 10, as stored in the mint.
pub const ANTHROPIC_SPLIT: i64 = 1_793_851_320;
/// The epoch its transfer fee went from 500 to 100 basis points, as stored in the mint.
pub const ANTHROPIC_FEE_EPOCH: u64 = 1050;

/// One share-equivalent of a locked token today: 0.1 token at nine decimals, multiplier 10.
pub const LOCKED_SHARE: u64 = 100_000_000;
/// One public share at six decimals.
pub const PUBLIC_SHARE: u64 = 1_000_000;

pub const ANCHOR_HAS_ONE: (&str, u32) = ("ConstraintHasOne", 2001);
pub const ANCHOR_SEEDS: (&str, u32) = ("ConstraintSeeds", 2006);
pub const ANCHOR_TOKEN_MINT: (&str, u32) = ("ConstraintTokenMint", 2014);
pub const ANCHOR_TOKEN_OWNER: (&str, u32) = ("ConstraintTokenOwner", 2015);
pub const ANCHOR_ASSOCIATED: (&str, u32) = ("ConstraintAssociated", 2009);
pub const ANCHOR_MINT_PROGRAM: (&str, u32) = ("ConstraintMintTokenProgram", 2022);
pub const ANCHOR_DUPLICATE: (&str, u32) = ("ConstraintDuplicateMutableAccount", 2040);
pub const ANCHOR_NOT_SIGNER: (&str, u32) = ("AccountNotSigner", 3010);
pub const ANCHOR_WRONG_OWNER: (&str, u32) = ("AccountOwnedByWrongProgram", 3007);
pub const ANCHOR_NOT_INITIALIZED: (&str, u32) = ("AccountNotInitialized", 3012);

fn thrown<T: std::fmt::Debug>(result: Result<T, String>, name: &str, code: u32) {
    let text = result.expect_err("should have been refused");
    assert!(text.contains(&format!("Error Code: {name}. Error Number: {code}.")), "expected {name}, got {text}");
}

pub fn refused<T: std::fmt::Debug>(result: Result<T, String>, error: UnderparError) {
    thrown(result, &error.name(), error.into());
}

pub fn refused_by_anchor<T: std::fmt::Debug>(result: Result<T, String>, (name, code): (&str, u32)) {
    thrown(result, name, code);
}

pub fn refused_by_token<T: std::fmt::Debug>(result: Result<T, String>, program: Pubkey, error: TokenError) {
    let text = result.expect_err("should have been refused");
    let name = format!("{error:?}");
    let wanted = format!("Program {program} failed: custom program error: {:#x}", error as u32);
    assert!(text.contains(&wanted), "expected {name} from the token program, got {text}");
}

/// The exact amount owed, in arbitrary precision, for comparison with the program.
pub fn exact_due(
    give_amount: u64,
    par_bps: u32,
    give_decimals: u8,
    give_multiplier: f64,
    get_decimals: u8,
    get_multiplier: f64,
) -> BigInt {
    let int = |n: u64| BigRational::from_integer(BigInt::from(n));
    let ten = |decimals: u8| BigRational::from_integer(BigInt::from(10).pow(decimals as u32));
    let float = |value: f64| BigRational::from_float(value).unwrap();
    let ui_given = int(give_amount) * float(give_multiplier) / ten(give_decimals);
    let ui_owed = ui_given * int(par_bps as u64) / int(10_000);
    (ui_owed * ten(get_decimals) / float(get_multiplier)).ceil().to_integer()
}

/// An extension for a test mint and the instruction that initialises it.
pub type MintExtension<'a> = (ExtensionType, &'a dyn Fn(&Pubkey) -> Instruction);

#[derive(Clone, Copy, Debug)]
pub struct Resting {
    pub address: Pubkey,
    pub vault: Pubkey,
    pub maker: Pubkey,
    pub give_mint: Pubkey,
    pub get_mint: Pubkey,
    pub par_bps: u32,
}

pub struct World {
    pub svm: LiteSVM,
    /// Pays every transaction fee, so a wallet's lamports only move with rent.
    pub payer: Pubkey,
    /// Compute units used by the last transaction that went through.
    pub units: u64,
    pub logs: Vec<String>,
    next_id: u64,
}

impl World {
    pub fn new() -> Self {
        // Signatures go unchecked so the issuers' real keys can be named as signers.
        // Who has signed is still decided by the signer flag on each account.
        let mut svm = LiteSVM::new().with_sigverify(false);
        let program = include_bytes!(concat!(env!("CARGO_TARGET_TMPDIR"), "/../deploy/underpar.so"));
        svm.add_program(underpar::ID, program).unwrap();

        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
        let token_2022 = std::fs::read(dir.join("token_2022.so")).expect("run scripts/fetch-mainnet-fixtures.sh first");
        svm.add_program(TOKEN_2022, &token_2022).unwrap();

        for mint in MINTS {
            let text = std::fs::read_to_string(dir.join(format!("{mint}.json"))).unwrap();
            let json: serde_json::Value = serde_json::from_str(&text).unwrap();
            let stored = &json["account"];
            let mut account = svm.get_account(&mint).unwrap_or_default();
            account.data =
                base64::engine::general_purpose::STANDARD.decode(stored["data"][0].as_str().unwrap()).unwrap();
            account.owner = stored["owner"].as_str().unwrap().parse().unwrap();
            account.lamports = stored["lamports"].as_u64().unwrap();
            svm.set_account(mint, account).unwrap();
        }

        let payer = Pubkey::new_unique();
        svm.airdrop(&payer, 1_000_000_000_000).unwrap();
        let mut w = World { svm, payer, units: 0, logs: Vec::new(), next_id: 1 };
        w.set_clock(NOW, EPOCH);
        w
    }

    pub fn set_clock(&mut self, unix_timestamp: i64, epoch: u64) {
        let mut clock = self.svm.get_sysvar::<Clock>();
        clock.unix_timestamp = unix_timestamp;
        clock.epoch = epoch;
        self.svm.set_sysvar(&clock);
    }

    pub fn set_time(&mut self, unix_timestamp: i64) {
        let epoch = self.clock().epoch;
        self.set_clock(unix_timestamp, epoch);
    }

    pub fn set_epoch(&mut self, epoch: u64) {
        let now = self.clock().unix_timestamp;
        self.set_clock(now, epoch);
    }

    pub fn clock(&self) -> Clock {
        self.svm.get_sysvar::<Clock>()
    }

    pub fn send(&mut self, ixs: &[Instruction]) -> Result<(), String> {
        self.svm.expire_blockhash();
        let message = Message::new_with_blockhash(ixs, Some(&self.payer), &self.svm.latest_blockhash());
        let signatures = vec![Default::default(); message.header.num_required_signatures as usize];
        let tx = VersionedTransaction { signatures, message: VersionedMessage::Legacy(message) };
        let meta = self.svm.send_transaction(tx).map_err(|e| format!("{:?}\n{}", e.err, e.meta.logs.join("\n")))?;
        self.units = meta.compute_units_consumed;
        self.logs = meta.logs;
        Ok(())
    }

    pub fn run(&mut self, accounts: impl ToAccountMetas, data: impl InstructionData) -> Result<(), String> {
        self.send(&[Instruction::new_with_bytes(underpar::ID, &data.data(), accounts.to_account_metas(None))])
    }

    /// The last transaction's event of this type.
    pub fn event<E: anchor_lang::Event + AnchorDeserialize + Discriminator>(&self) -> E {
        self.logs
            .iter()
            .filter_map(|line| line.strip_prefix("Program data: "))
            .filter_map(|text| base64::engine::general_purpose::STANDARD.decode(text).ok())
            .find(|bytes| bytes.starts_with(E::DISCRIMINATOR))
            .map(|bytes| E::try_from_slice(&bytes[E::DISCRIMINATOR.len()..]).unwrap())
            .expect("event not logged")
    }

    pub fn wallet(&mut self) -> Pubkey {
        let wallet = Pubkey::new_unique();
        self.svm.airdrop(&wallet, 10_000_000_000).unwrap();
        wallet
    }

    pub fn token_program(&self, mint: &Pubkey) -> Pubkey {
        self.svm.get_account(mint).unwrap().owner
    }

    pub fn ata(&self, owner: &Pubkey, mint: &Pubkey) -> Pubkey {
        spl_associated_token_account_interface::address::get_associated_token_address_with_program_id(
            owner,
            mint,
            &self.token_program(mint),
        )
    }

    /// Opens the owner's associated account through the real programs.
    pub fn open(&mut self, owner: &Pubkey, mint: &Pubkey) -> Pubkey {
        let ix = spl_associated_token_account_interface::instruction::create_associated_token_account_idempotent(
            &self.payer,
            owner,
            mint,
            &self.token_program(mint),
        );
        self.send(&[ix]).unwrap();
        self.ata(owner, mint)
    }

    /// Adds to a balance by writing the account: the issuers' mint keys are not ours to mint with.
    pub fn fund(&mut self, owner: &Pubkey, mint: &Pubkey, amount: u64) -> Pubkey {
        let address = self.open(owner, mint);
        let mut account = self.svm.get_account(&address).unwrap();
        let held = u64::from_le_bytes(account.data[64..72].try_into().unwrap());
        account.data[64..72].copy_from_slice(&(held + amount).to_le_bytes());
        self.svm.set_account(address, account).unwrap();
        address
    }

    pub fn exists(&self, address: &Pubkey) -> bool {
        self.svm.get_account(address).is_some_and(|a| a.lamports > 0)
    }

    pub fn lamports(&self, address: &Pubkey) -> u64 {
        self.svm.get_balance(address).unwrap_or(0)
    }

    pub fn balance(&self, token_account: &Pubkey) -> u64 {
        let account = self.svm.get_account(token_account).unwrap();
        StateWithExtensions::<TokenState>::unpack(&account.data).unwrap().base.amount
    }

    pub fn held(&self, owner: &Pubkey, mint: &Pubkey) -> u64 {
        self.balance(&self.ata(owner, mint))
    }

    /// Transfer fees sitting in a token account until someone harvests them.
    pub fn withheld(&self, token_account: &Pubkey) -> u64 {
        let account = self.svm.get_account(token_account).unwrap();
        let state = StateWithExtensions::<TokenState>::unpack(&account.data).unwrap();
        state.get_extension::<TransferFeeAmount>().map(|fees| u64::from(fees.withheld_amount)).unwrap_or(0)
    }

    pub fn order(&self, address: &Pubkey) -> Option<Order> {
        let account = self.svm.get_account(address).filter(|a| a.owner == underpar::ID)?;
        Some(Order::try_deserialize(&mut account.data.as_slice()).unwrap())
    }

    fn mint_extension<E: Extension + anchor_lang::__private::bytemuck::Pod>(&self, mint: &Pubkey) -> Option<E> {
        let account = self.svm.get_account(mint).unwrap();
        let state = StateWithExtensions::<MintState>::unpack(&account.data).unwrap();
        state.get_extension::<E>().ok().copied()
    }

    pub fn decimals(&self, mint: &Pubkey) -> u8 {
        let account = self.svm.get_account(mint).unwrap();
        StateWithExtensions::<MintState>::unpack(&account.data).unwrap().base.decimals
    }

    /// The multiplier in force at the world's clock.
    pub fn multiplier(&self, mint: &Pubkey) -> f64 {
        match self.mint_extension::<ScaledUiAmountConfig>(mint) {
            Some(config) if self.clock().unix_timestamp >= i64::from(config.new_multiplier_effective_timestamp) => {
                config.new_multiplier.into()
            }
            Some(config) => config.multiplier.into(),
            None => 1.0,
        }
    }

    /// The transfer fee in force at the world's epoch.
    pub fn fee(&self, mint: &Pubkey) -> Option<TransferFee> {
        self.mint_extension::<TransferFeeConfig>(mint).map(|config| *config.get_epoch_fee(self.clock().epoch))
    }

    pub fn fee_on(&self, mint: &Pubkey, amount: u64) -> u64 {
        self.fee(mint).map_or(0, |fee| fee.calculate_fee(amount).unwrap())
    }

    /// What the order's maker is owed for `give_amount`, from arbitrary precision arithmetic.
    pub fn due(&self, order: &Resting, give_amount: u64) -> u64 {
        exact_due(
            give_amount,
            order.par_bps,
            self.decimals(&order.give_mint),
            self.multiplier(&order.give_mint),
            self.decimals(&order.get_mint),
            self.multiplier(&order.get_mint),
        )
        .try_into()
        .unwrap()
    }

    /// What a taker has to send for the maker to receive `due`.
    pub fn pay_for(&self, order: &Resting, due: u64) -> u64 {
        self.fee(&order.get_mint).map_or(due, |fee| fee.calculate_pre_fee_amount(due).unwrap())
    }

    pub fn order_address(maker: &Pubkey, id: u64) -> Pubkey {
        Pubkey::find_program_address(&[ORDER_SEED, maker.as_ref(), &id.to_le_bytes()], &underpar::ID).0
    }

    pub fn vault_address(order: &Pubkey) -> Pubkey {
        Pubkey::find_program_address(&[VAULT_SEED, order.as_ref()], &underpar::ID).0
    }

    pub fn next_id(&mut self) -> u64 {
        self.next_id += 1;
        self.next_id
    }

    pub fn place_accounts(
        &self,
        maker: Pubkey,
        give_mint: Pubkey,
        get_mint: Pubkey,
        id: u64,
    ) -> underpar::accounts::Place {
        let order = Self::order_address(&maker, id);
        underpar::accounts::Place {
            maker,
            order,
            vault: Self::vault_address(&order),
            give_mint,
            get_mint,
            maker_give_account: self.ata(&maker, &give_mint),
            give_token_program: self.token_program(&give_mint),
            system_program: SYSTEM,
        }
    }

    pub fn place(
        &mut self,
        maker: Pubkey,
        give_mint: Pubkey,
        get_mint: Pubkey,
        give_amount: u64,
        par_bps: u32,
        expires_at: i64,
    ) -> Result<Resting, String> {
        let id = self.next_id();
        let accounts = self.place_accounts(maker, give_mint, get_mint, id);
        let order = Resting { address: accounts.order, vault: accounts.vault, maker, give_mint, get_mint, par_bps };
        self.run(accounts, underpar::instruction::Place { id, give_amount, par_bps, expires_at })?;
        Ok(order)
    }

    pub fn fill_accounts(&self, taker: Pubkey, order: &Resting) -> underpar::accounts::Fill {
        underpar::accounts::Fill {
            taker,
            maker: order.maker,
            order: order.address,
            vault: order.vault,
            give_mint: order.give_mint,
            get_mint: order.get_mint,
            taker_give_account: self.ata(&taker, &order.give_mint),
            taker_get_account: self.ata(&taker, &order.get_mint),
            maker_get_account: self.ata(&order.maker, &order.get_mint),
            give_token_program: self.token_program(&order.give_mint),
            get_token_program: self.token_program(&order.get_mint),
        }
    }

    /// Opens the two receiving accounts first, as a client would, so the fill is measured alone.
    pub fn fill(&mut self, taker: Pubkey, order: &Resting, give_amount: u64, max_pay: u64) -> Result<(), String> {
        self.open(&order.maker, &order.get_mint);
        self.open(&taker, &order.give_mint);
        let accounts = self.fill_accounts(taker, order);
        self.run(accounts, underpar::instruction::Fill { give_amount, max_pay })
    }

    pub fn cancel_accounts(&self, order: &Resting) -> underpar::accounts::Cancel {
        underpar::accounts::Cancel {
            maker: order.maker,
            order: order.address,
            vault: order.vault,
            give_mint: order.give_mint,
            maker_give_account: self.ata(&order.maker, &order.give_mint),
            give_token_program: self.token_program(&order.give_mint),
        }
    }

    pub fn cancel(&mut self, order: &Resting) -> Result<(), String> {
        let accounts = self.cancel_accounts(order);
        self.run(accounts, underpar::instruction::Cancel {})
    }

    fn key(optional: impl Into<Option<Pubkey>>) -> Pubkey {
        optional.into().expect("the mint has no such authority")
    }

    pub fn pause(&mut self, mint: &Pubkey) -> Result<(), String> {
        let authority = Self::key(self.mint_extension::<PausableConfig>(mint).unwrap().authority);
        self.send(&[token_2022::extension::pausable::instruction::pause(&TOKEN_2022, mint, &authority, &[]).unwrap()])
    }

    pub fn resume(&mut self, mint: &Pubkey) -> Result<(), String> {
        let authority = Self::key(self.mint_extension::<PausableConfig>(mint).unwrap().authority);
        self.send(&[token_2022::extension::pausable::instruction::resume(&TOKEN_2022, mint, &authority, &[]).unwrap()])
    }

    fn freeze_authority(&self, mint: &Pubkey) -> Pubkey {
        let account = self.svm.get_account(mint).unwrap();
        Option::from(StateWithExtensions::<MintState>::unpack(&account.data).unwrap().base.freeze_authority).unwrap()
    }

    pub fn freeze(&mut self, token_account: &Pubkey, mint: &Pubkey) -> Result<(), String> {
        let authority = self.freeze_authority(mint);
        self.send(
            &[token_2022::instruction::freeze_account(&TOKEN_2022, token_account, mint, &authority, &[]).unwrap()],
        )
    }

    pub fn thaw(&mut self, token_account: &Pubkey, mint: &Pubkey) -> Result<(), String> {
        let authority = self.freeze_authority(mint);
        self.send(&[token_2022::instruction::thaw_account(&TOKEN_2022, token_account, mint, &authority, &[]).unwrap()])
    }

    /// Whether token accounts opened from now on start frozen, which the freeze authority decides.
    pub fn default_frozen(&mut self, mint: &Pubkey, frozen: bool) -> Result<(), String> {
        use token_2022::{
            extension::default_account_state::instruction::update_default_account_state, state::AccountState,
        };
        let authority = self.freeze_authority(mint);
        let state = if frozen { AccountState::Frozen } else { AccountState::Initialized };
        self.send(&[update_default_account_state(&TOKEN_2022, mint, &authority, &[], &state).unwrap()])
    }

    /// The permanent delegate moves tokens out of an account it does not own.
    pub fn delegate_pull(&mut self, mint: &Pubkey, from: &Pubkey, to: &Pubkey, amount: u64) -> Result<(), String> {
        use token_2022::extension::permanent_delegate::PermanentDelegate;
        let delegate = Self::key(self.mint_extension::<PermanentDelegate>(mint).unwrap().delegate);
        let decimals = self.decimals(mint);
        let ix =
            token_2022::instruction::transfer_checked(&TOKEN_2022, from, mint, to, &delegate, &[], amount, decimals);
        self.send(&[ix.unwrap()])
    }

    pub fn set_multiplier(&mut self, mint: &Pubkey, multiplier: f64, effective: i64) -> Result<(), String> {
        let authority = Self::key(self.mint_extension::<ScaledUiAmountConfig>(mint).unwrap().authority);
        let ix = token_2022::extension::scaled_ui_amount::instruction::update_multiplier(
            &TOKEN_2022,
            mint,
            &authority,
            &[],
            multiplier,
            effective,
        );
        self.send(&[ix.unwrap()])
    }

    pub fn set_fee(&mut self, mint: &Pubkey, basis_points: u16, maximum: u64) -> Result<(), String> {
        let authority =
            Self::key(self.mint_extension::<TransferFeeConfig>(mint).unwrap().transfer_fee_config_authority);
        let ix = token_2022::extension::transfer_fee::instruction::set_transfer_fee(
            &TOKEN_2022,
            mint,
            &authority,
            &[],
            basis_points,
            maximum,
        );
        self.send(&[ix.unwrap()])
    }

    pub fn set_hook(&mut self, mint: &Pubkey, program: Option<Pubkey>) -> Result<(), String> {
        let authority = Self::key(self.mint_extension::<TransferHook>(mint).unwrap().authority);
        let ix = token_2022::extension::transfer_hook::instruction::update(&TOKEN_2022, mint, &authority, &[], program);
        self.send(&[ix.unwrap()])
    }

    /// A mint of our own, for the cases the four real mints do not cover.
    pub fn new_mint(&mut self, program: Pubkey, decimals: u8, extension: Option<MintExtension>) -> Pubkey {
        let mint = Pubkey::new_unique();
        let types: Vec<ExtensionType> = extension.iter().map(|(kind, _)| *kind).collect();
        let space = ExtensionType::try_calculate_account_len::<MintState>(&types).unwrap();
        let mut data = 0u32.to_le_bytes().to_vec();
        data.extend_from_slice(&self.svm.minimum_balance_for_rent_exemption(space).to_le_bytes());
        data.extend_from_slice(&(space as u64).to_le_bytes());
        data.extend_from_slice(program.as_ref());
        let mut ixs = vec![Instruction::new_with_bytes(
            SYSTEM,
            &data,
            vec![AccountMeta::new(self.payer, true), AccountMeta::new(mint, true)],
        )];
        ixs.extend(extension.map(|(_, initialize)| initialize(&mint)));
        ixs.push(token_2022::instruction::initialize_mint2(&program, &mint, &self.payer, None, decimals).unwrap());
        self.send(&ixs).unwrap();
        mint
    }
}

/// SplitMix64, so every random test replays the same way.
pub struct Rng(pub u64);

impl Rng {
    pub fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    /// A number from `low` to `high`, both included.
    pub fn range(&mut self, low: u64, high: u64) -> u64 {
        low + self.next() % (high - low + 1)
    }

    pub fn pick<T: Copy>(&mut self, from: &[T]) -> T {
        from[self.range(0, from.len() as u64 - 1) as usize]
    }
}
