mod common;

use {
    anchor_lang::prelude::Pubkey,
    anchor_spl::token_2022::spl_token_2022::{
        extension::{transfer_fee::TransferFeeConfig, BaseStateWithExtensions, StateWithExtensions},
        state::Mint,
    },
    common::*,
    underpar::{error::UnderparError, events::Filled},
};

const PAIRS: [(Pubkey, Pubkey); 4] = [(ANTHROPIC, ANT), (ANT, ANTHROPIC), (SPACEX, SPCX), (SPCX, SPACEX)];
const STARTING_BALANCE: u64 = 1_000_000_000_000_000_000;

struct Live {
    order: Resting,
    /// Lamports the maker put into the order and its vault.
    rent: u64,
}

struct Run {
    w: World,
    rng: Rng,
    makers: Vec<Pubkey>,
    takers: Vec<Pubkey>,
    live: Vec<Live>,
    starting_lamports: u64,
    /// Every unit of each mint the wallets started with, wherever it sits later.
    supply: [u64; 4],
}

impl Run {
    fn new(seed: u64) -> Self {
        let mut w = World::new();
        let makers: Vec<Pubkey> = (0..3).map(|_| w.wallet()).collect();
        let takers: Vec<Pubkey> = (0..2).map(|_| w.wallet()).collect();
        for wallet in makers.iter().chain(&takers) {
            for mint in MINTS {
                w.fund(wallet, &mint, STARTING_BALANCE);
            }
        }
        let starting_lamports = w.lamports(&makers[0]);
        let mut run = Run { w, rng: Rng(seed), makers, takers, live: Vec::new(), starting_lamports, supply: [0; 4] };
        run.supply = MINTS.map(|mint| run.accounted(&mint));
        run
    }

    /// Balances and withheld fees in every wallet and vault, plus the fees already harvested to the mint.
    fn accounted(&self, mint: &Pubkey) -> u64 {
        let w = &self.w;
        let wallets = self.makers.iter().chain(&self.takers).map(|wallet| w.ata(wallet, mint));
        let vaults = self.live.iter().filter(|live| live.order.give_mint == *mint).map(|live| live.order.vault);
        let held: u64 = wallets.chain(vaults).map(|account| w.balance(&account) + w.withheld(&account)).sum();
        let account = w.svm.get_account(mint).unwrap();
        let state = StateWithExtensions::<Mint>::unpack(&account.data).unwrap();
        let harvested =
            state.get_extension::<TransferFeeConfig>().map_or(0, |config| u64::from(config.withheld_amount));
        held + harvested
    }

    fn check(&self) {
        let w = &self.w;
        for live in &self.live {
            let stored = w.order(&live.order.address).expect("a live order has its account");
            assert_eq!(w.balance(&live.order.vault), stored.give_remaining);
            assert!(stored.give_remaining > 0);
        }
        for maker in &self.makers {
            let locked: u64 = self.live.iter().filter(|live| live.order.maker == *maker).map(|live| live.rent).sum();
            assert_eq!(w.lamports(maker), self.starting_lamports - locked);
        }
        // fees move from balances to withheld amounts to the mint, and nothing is made or lost
        for (mint, supply) in MINTS.iter().zip(self.supply) {
            assert_eq!(self.accounted(mint), supply);
        }
        let open = w.svm.get_program_accounts(&underpar::ID).len();
        assert_eq!(open, self.live.len());
    }

    fn place(&mut self) {
        let maker = self.rng.pick(&self.makers);
        let (give_mint, get_mint) = self.rng.pick(&PAIRS);
        let give_amount = match self.rng.range(0, 9) {
            0 => self.rng.range(1, 200),
            _ => self.rng.range(1, 50_000_000_000),
        };
        let par_bps = self.rng.range(1, 30_000) as u32;
        let arrives = give_amount - self.w.fee_on(&give_mint, give_amount);
        let before = self.w.lamports(&maker);

        let placed = self.w.place(maker, give_mint, get_mint, give_amount, par_bps, 0);
        if arrives == 0 {
            // the fee ate the whole transfer
            return refused(placed, UnderparError::ZeroAmount);
        }
        let order = placed.unwrap();
        assert_eq!(self.w.balance(&order.vault), arrives);
        self.live.push(Live { order, rent: before - self.w.lamports(&maker) });
    }

    fn fill(&mut self) {
        if self.live.is_empty() {
            return;
        }
        let at = self.rng.range(0, self.live.len() as u64 - 1) as usize;
        let order = self.live[at].order;
        let taker = self.rng.pick(&self.takers);
        let remaining = self.w.balance(&order.vault);
        let give_amount = match self.rng.range(0, 3) {
            0 => remaining,
            1 => self.rng.range(1, remaining.min(1_000)),
            _ => self.rng.range(1, remaining),
        };

        let due = self.w.due(&order, give_amount);
        let pay = self.w.pay_for(&order, due);
        let taker_fee = self.w.fee_on(&order.give_mint, give_amount);
        let maker_before = self.w.held(&order.maker, &order.get_mint);
        let paying_before = self.w.held(&taker, &order.get_mint);
        let receiving_before = self.w.held(&taker, &order.give_mint);

        if pay > 0 && self.rng.range(0, 4) == 0 {
            refused(self.w.fill(taker, &order, give_amount, pay - 1), UnderparError::PayAboveMax);
        }
        self.w.fill(taker, &order, give_amount, pay).unwrap();

        // the maker is paid the exact price or more, never less, and the taker never more than agreed
        let received = self.w.held(&order.maker, &order.get_mint) - maker_before;
        assert!(received >= due);
        assert_eq!(paying_before - self.w.held(&taker, &order.get_mint), pay);
        assert_eq!(self.w.held(&taker, &order.give_mint) - receiving_before, give_amount - taker_fee);
        let filled: Filled = self.w.event();
        assert_eq!((filled.give_amount, filled.paid, filled.received), (give_amount, pay, received));
        assert_eq!(filled.give_remaining, remaining - give_amount);

        if give_amount == remaining {
            assert!(!self.w.exists(&order.vault) && !self.w.exists(&order.address));
            self.live.swap_remove(at);
        }
    }

    fn cancel(&mut self) {
        if self.live.is_empty() {
            return;
        }
        let at = self.rng.range(0, self.live.len() as u64 - 1) as usize;
        let order = self.live.swap_remove(at).order;
        let remaining = self.w.balance(&order.vault);
        let before = self.w.held(&order.maker, &order.give_mint);
        self.w.cancel(&order).unwrap();
        let fee = self.w.fee_on(&order.give_mint, remaining);
        assert_eq!(self.w.held(&order.maker, &order.give_mint) - before, remaining - fee);
        assert!(!self.w.exists(&order.vault) && !self.w.exists(&order.address));
    }

    /// The issuer changes a mint's terms under the resting orders.
    fn issuer_moves(&mut self) {
        let now = self.w.clock().unix_timestamp;
        match self.rng.range(0, 2) {
            0 => {
                let mint = self.rng.pick(&MINTS);
                let multiplier = self.rng.pick(&[1.0, 2.0, 5.0, 10.0, 1.4861347, 0.25, 33.333]);
                self.w.set_multiplier(&mint, multiplier, now).unwrap();
            }
            1 => {
                let epoch = self.rng.pick(&[ANTHROPIC_FEE_EPOCH - 1, ANTHROPIC_FEE_EPOCH, EPOCH]);
                self.w.set_epoch(epoch);
            }
            _ => self.w.set_time(now + self.rng.range(1, 86_400) as i64),
        }
    }
}

#[test]
fn random_sequences_keep_every_order_whole() {
    for seed in 1..=8 {
        let mut run = Run::new(seed);
        for _ in 0..250 {
            match run.rng.range(0, 99) {
                0..=29 if run.live.len() < 8 => run.place(),
                0..=74 => run.fill(),
                75..=91 => run.cancel(),
                _ => run.issuer_moves(),
            }
            run.check();
        }

        while !run.live.is_empty() {
            run.cancel();
            run.check();
        }
        // every order is gone and every lamport of rent is back with its maker
        assert!(run.w.svm.get_program_accounts(&underpar::ID).is_empty());
        for maker in &run.makers {
            assert_eq!(run.w.lamports(maker), run.starting_lamports);
        }
    }
}
