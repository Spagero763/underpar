mod common;

use {
    common::exact_due,
    num_bigint::BigInt,
    num_rational::BigRational,
    proptest::prelude::*,
    underpar::par::{due, Multiplier, Side},
};

fn multiplier(value: f64) -> Multiplier {
    Multiplier::from_f64_bits(value.to_bits()).unwrap()
}

fn side(decimals: u8, value: f64) -> Side {
    Side { decimals, multiplier: multiplier(value) }
}

fn as_rational(m: Multiplier) -> BigRational {
    let mantissa = BigRational::from_integer(BigInt::from(m.mantissa));
    let two = BigRational::from_integer(BigInt::from(2));
    mantissa * two.pow(m.exponent)
}

#[test]
fn decodes_a_double_to_its_exact_value() {
    assert_eq!(multiplier(1.0), Multiplier { mantissa: 1, exponent: 0 });
    assert_eq!(multiplier(5.0), Multiplier { mantissa: 5, exponent: 0 });
    assert_eq!(multiplier(10.0), Multiplier { mantissa: 5, exponent: 1 });
    assert_eq!(multiplier(0.5), Multiplier { mantissa: 1, exponent: -1 });

    // not a binary fraction: the stored double is close to 1.4861347 and is taken as it is
    for value in [1.4861347, 0.1, 1.0 / 3.0, f64::MAX, f64::MIN_POSITIVE, 1e-9, 123_456.789] {
        assert_eq!(as_rational(multiplier(value)), BigRational::from_float(value).unwrap(), "{value}");
    }
}

#[test]
fn refuses_what_is_not_a_positive_normal_number() {
    for value in [0.0, -0.0, -1.0, -10.0, f64::MIN_POSITIVE / 2.0, f64::INFINITY, f64::NEG_INFINITY, f64::NAN] {
        assert_eq!(Multiplier::from_f64_bits(value.to_bits()), None, "{value}");
    }
}

#[test]
fn one_locked_share_at_97_percent_of_par() {
    // 0.1 token at multiplier 10 is one share-equivalent, owed 0.97 of a six decimal share
    assert_eq!(due(100_000_000, 9_700, &side(9, 10.0), &side(6, 1.0)), Some(970_000));
    // the SpaceX token carries multiplier 5
    assert_eq!(due(200_000_000, 8_300, &side(9, 5.0), &side(6, 1.0)), Some(830_000));
    // before the split the same raw amount was a tenth of a share
    assert_eq!(due(100_000_000, 9_700, &side(9, 1.0), &side(6, 1.0)), Some(97_000));
}

#[test]
fn a_bid_runs_the_other_way() {
    // one public share bidding for 1.5 locked share-equivalents, which is 0.15 token
    assert_eq!(due(1_000_000, 15_000, &side(6, 1.0), &side(9, 10.0)), Some(150_000_000));
}

#[test]
fn rounds_up_so_the_maker_is_never_short() {
    let (locked, public) = (side(9, 10.0), side(6, 1.0));
    // one base unit is worth 0.0000097 of a base unit of the share: it still costs one
    assert_eq!(due(1, 9_700, &locked, &public), Some(1));
    // 103 base units are worth 0.9991, 104 are worth 1.0088
    assert_eq!(due(103, 9_700, &locked, &public), Some(1));
    assert_eq!(due(104, 9_700, &locked, &public), Some(2));
    assert_eq!(due(0, 9_700, &locked, &public), Some(0));
}

#[test]
fn refuses_rather_than_wraps() {
    // the answer is above u64
    assert_eq!(due(u64::MAX, u32::MAX, &side(0, 10.0), &side(6, 1.0)), None);
    // a power of ten that no 256 bit number holds
    assert_eq!(due(1, 1, &side(0, 1.0), &side(255, 1.0)), None);
    // a shift that would drop bits
    assert_eq!(due(1, 1, &side(0, f64::MAX), &side(0, f64::MIN_POSITIVE)), None);
    assert_eq!(due(1, 1, &side(0, f64::MIN_POSITIVE), &side(0, f64::MAX)), None);
}

fn working_multiplier() -> impl Strategy<Value = f64> {
    prop_oneof![
        Just(1.0),
        Just(5.0),
        Just(10.0),
        Just(1.4861347),
        // any double from about one millionth to one million
        (0u64..(1 << 52), -20i32..20)
            .prop_map(|(fraction, exponent)| f64::from_bits(((1023 + exponent) as u64) << 52 | fraction)),
    ]
}

fn any_normal_double() -> impl Strategy<Value = f64> {
    (0u64..(1 << 52), 1u64..0x7ff).prop_map(|(fraction, exponent)| f64::from_bits(exponent << 52 | fraction))
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 20_000, failure_persistence: None, ..ProptestConfig::default() })]

    #[test]
    fn matches_arbitrary_precision_in_the_working_range(
        give_amount in any::<u64>(),
        par_bps in 1u32..=1_000_000,
        give_decimals in 0u8..=12,
        get_decimals in 0u8..=12,
        give_multiplier in working_multiplier(),
        get_multiplier in working_multiplier(),
    ) {
        let exact = exact_due(give_amount, par_bps, give_decimals, give_multiplier, get_decimals, get_multiplier);
        let ours = due(give_amount, par_bps, &side(give_decimals, give_multiplier), &side(get_decimals, get_multiplier));
        // here nothing overflows on the way, so the only refusal is an answer above u64
        prop_assert_eq!(ours, u64::try_from(exact).ok());
    }

    #[test]
    fn is_never_wrong_for_any_mint(
        give_amount in any::<u64>(),
        par_bps in any::<u32>(),
        give_decimals in any::<u8>(),
        get_decimals in any::<u8>(),
        give_multiplier in any_normal_double(),
        get_multiplier in any_normal_double(),
    ) {
        let ours = due(give_amount, par_bps, &side(give_decimals, give_multiplier), &side(get_decimals, get_multiplier));
        if let Some(ours) = ours {
            let exact = exact_due(give_amount, par_bps, give_decimals, give_multiplier, get_decimals, get_multiplier);
            prop_assert_eq!(BigInt::from(ours), exact);
        }
    }

    #[test]
    fn filling_in_pieces_never_pays_less(
        whole in 2u64..=u64::MAX / 2,
        cut in any::<u64>(),
        par_bps in 1u32..=100_000,
        give_multiplier in working_multiplier(),
        get_multiplier in working_multiplier(),
    ) {
        let (give, get) = (side(9, give_multiplier), side(6, get_multiplier));
        let first = 1 + cut % (whole - 1);
        let pieces = (due(first, par_bps, &give, &get), due(whole - first, par_bps, &give, &get));
        if let (Some(a), Some(b), Some(together)) = (pieces.0, pieces.1, due(whole, par_bps, &give, &get)) {
            prop_assert!(a as u128 + b as u128 >= together as u128);
            // and never by more than the one unit each piece rounds up
            prop_assert!(a as u128 + b as u128 <= together as u128 + 1);
        }
    }
}
