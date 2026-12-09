import pytest

from app.rules.safe_eval import (
    MAX_EXPRESSION_LENGTH,
    ExpressionEvaluationError,
    UnsafeExpressionError,
    compile_expression,
)

NAMES = frozenset(
    {"velocity_1m", "amount_major", "country", "blocked_countries", "is_new_beneficiary", "amount_to_avg_ratio"}
)
CONTEXT = {
    "velocity_1m": 6.0,
    "amount_major": 1500.0,
    "country": "KP",
    "blocked_countries": ("KP", "IR"),
    "is_new_beneficiary": 1.0,
    "amount_to_avg_ratio": 12.0,
}


@pytest.mark.parametrize(
    ("expression", "expected"),
    [
        ("velocity_1m > 5", True),
        ("velocity_1m > 5 and amount_major < 1000", False),
        ("velocity_1m > 10 or country in blocked_countries", True),
        ("country not in ['IN', 'US']", True),
        ("country in ('KP', 'SY')", True),
        ("not velocity_1m > 5", False),
        ("0 < velocity_1m <= 6", True),
        ("0 < velocity_1m < 6", False),
        ("amount_major / 2 + 1 >= 751", True),
        ("amount_major * 2 - 1 == 2999", True),
        ("-amount_major < 0", True),
        ("amount_to_avg_ratio > 10 and is_new_beneficiary == 1", True),
        ("True", True),
        ("False or velocity_1m != 6", False),
    ],
)
def test_evaluates_whitelisted_expressions(expression: str, expected: bool) -> None:
    assert compile_expression(expression, NAMES).evaluate(CONTEXT) is expected


@pytest.mark.parametrize(
    "expression",
    [
        "country.lower() == 'kp'",  # attribute access and call
        "len(country) == 2",  # function call
        "__import__('os').system('id') == 0",  # import through a call
        "velocity_1m.__class__ == float",  # dunder attribute
        "__builtins__ == 1",  # dunder name
        "blocked_countries[0] == 'KP'",  # subscript
        "(lambda: 1)() == 1",  # lambda
        "[c for c in blocked_countries] == []",  # comprehension
        "f'{country}' == 'KP'",  # f-string
        "(alias := velocity_1m) > 1",  # walrus
        "velocity_1m ** 2 > 1",  # power operator (unbounded cost)
        "velocity_1m % 2 == 0",  # modulo is not whitelisted
        "velocity_1m << 2 > 1",  # bit shift
        "unknown_name > 1",  # name outside the vocabulary
        "velocity_1m + 1",  # not a boolean condition
        "1 if velocity_1m else 0",  # conditional expression
        "{'a': 1} == {}",  # dict literal
        "{1, 2} == {1}",  # set literal
        "b'x' == b'x'",  # bytes constant
        "None == None",  # None constant
        "...",  # ellipsis
        "velocity_1m >",  # syntax error
        "import os",  # statement
        "",  # empty
    ],
)
def test_rejects_anything_outside_the_whitelist(expression: str) -> None:
    with pytest.raises(UnsafeExpressionError):
        compile_expression(expression, NAMES)


def test_rejects_overly_long_expressions() -> None:
    expression = " or ".join(["velocity_1m > 5"] * 40)
    assert len(expression) > MAX_EXPRESSION_LENGTH
    with pytest.raises(UnsafeExpressionError, match="longer than"):
        compile_expression(expression, NAMES)


@pytest.mark.parametrize(
    "expression",
    [
        "amount_major / 0 > 1",  # division by zero
        "country > 5",  # str vs number comparison
        "'a' * 3 == 'aaa'",  # string repetition is refused (arithmetic is numeric only)
        "country + 1 == 2",
        "velocity_1m in 5",  # membership test against a number
    ],
)
def test_runtime_errors_are_reported_not_raised_raw(expression: str) -> None:
    compiled = compile_expression(expression, NAMES)
    with pytest.raises(ExpressionEvaluationError):
        compiled.evaluate(CONTEXT)


def test_boolean_operators_short_circuit() -> None:
    compiled = compile_expression("velocity_1m < 1 and amount_major / 0 > 1", NAMES)
    assert compiled.evaluate(CONTEXT) is False


def test_reports_names_used() -> None:
    compiled = compile_expression("velocity_1m > 5 and country in blocked_countries", NAMES)
    assert compiled.names == {"velocity_1m", "country", "blocked_countries"}
