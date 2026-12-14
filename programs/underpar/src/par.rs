pub use wide::U256;

#[allow(clippy::manual_div_ceil)]
mod wide {
    uint::construct_uint! {
        pub struct U256(4);
    }
}

pub const BPS: u64 = 10_000;

/// A multiplier as `mantissa * 2^exponent`, the exact value of the f64 stored in the mint.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Multiplier {
    pub mantissa: u64,
    pub exponent: i32,
}

impl Multiplier {
    pub const ONE: Multiplier = Multiplier { mantissa: 1, exponent: 0 };

    /// Decodes IEEE 754 double bits. Token-2022 only stores positive normal numbers, so anything else is refused.
    pub fn from_f64_bits(bits: u64) -> Option<Multiplier> {
        let biased = (bits >> 52) & 0x7ff;
        if bits >> 63 != 0 || biased == 0 || biased == 0x7ff {
            return None;
        }
        let mantissa = (bits & ((1 << 52) - 1)) | (1 << 52);
        let shift = mantissa.trailing_zeros();
        Some(Multiplier { mantissa: mantissa >> shift, exponent: biased as i32 - 1075 + shift as i32 })
    }
}

/// What the par maths needs to know about one mint.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Side {
    pub decimals: u8,
    pub multiplier: Multiplier,
}

/// Raw amount of the get mint owed for `give_amount` raw units of the give mint at `par_bps`,
/// rounded up so the maker never receives less than the price:
///
/// ceil(give_amount * give.multiplier / 10^give.decimals * par_bps / 10,000 * 10^get.decimals / get.multiplier)
///
/// `None` when a term or the result does not fit.
pub fn due(give_amount: u64, par_bps: u32, give: &Side, get: &Side) -> Option<u64> {
    let mut numerator =
        U256::from(give_amount).checked_mul(U256::from(par_bps))?.checked_mul(U256::from(give.multiplier.mantissa))?;
    let mut denominator = U256::from(get.multiplier.mantissa).checked_mul(U256::from(BPS))?;

    let decimals = i32::from(get.decimals) - i32::from(give.decimals);
    let tens = U256::from(10u8).checked_pow(U256::from(decimals.unsigned_abs()))?;
    if decimals >= 0 {
        numerator = numerator.checked_mul(tens)?;
    } else {
        denominator = denominator.checked_mul(tens)?;
    }

    let twos = give.multiplier.exponent - get.multiplier.exponent;
    if twos >= 0 {
        numerator = checked_shl(numerator, twos.unsigned_abs())?;
    } else {
        denominator = checked_shl(denominator, twos.unsigned_abs())?;
    }

    let (quotient, remainder) = numerator.div_mod(denominator);
    let rounded = if remainder.is_zero() { quotient } else { quotient.checked_add(U256::one())? };
    u64::try_from(rounded).ok()
}

fn checked_shl(value: U256, bits: u32) -> Option<U256> {
    if value.is_zero() {
        return Some(value);
    }
    (value.leading_zeros() >= bits).then(|| value << bits)
}
