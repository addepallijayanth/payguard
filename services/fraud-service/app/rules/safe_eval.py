"""A safe expression language for fraud rules, compiled from Python's ``ast`` (never ``eval``).

Only a strict whitelist of nodes is accepted: boolean operators, comparisons (including ``in``
and ``not in``), ``not``/unary minus/plus, arithmetic ``+ - * /`` on numbers, names from a
fixed vocabulary, constants (int, float, str, bool) and list/tuple literals. Everything else
(attribute access, calls, subscripts, lambdas, comprehensions, f-strings, walrus, ...) is
rejected at compile time. The validated tree is turned into nested closures, so evaluating a
rule costs a few microseconds and never touches the Python compiler.
"""

import ast
import operator
from collections.abc import Callable, Collection, Mapping
from dataclasses import dataclass
from typing import Any, Final

MAX_EXPRESSION_LENGTH: Final = 500
MAX_NODES: Final = 120

Evaluator = Callable[[Mapping[str, Any]], Any]


class UnsafeExpressionError(ValueError):
    """The expression is syntactically invalid or uses something outside the whitelist."""


class ExpressionEvaluationError(RuntimeError):
    """The expression failed at runtime (type mismatch, division by zero, ...)."""


_COMPARATORS: Final[dict[type[ast.cmpop], Callable[[Any, Any], bool]]] = {
    ast.Eq: operator.eq,
    ast.NotEq: operator.ne,
    ast.Lt: operator.lt,
    ast.LtE: operator.le,
    ast.Gt: operator.gt,
    ast.GtE: operator.ge,
    ast.In: lambda left, right: left in right,
    ast.NotIn: lambda left, right: left not in right,
}
_ARITHMETIC: Final[dict[type[ast.operator], Callable[[Any, Any], Any]]] = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
}
_CONSTANT_TYPES: Final = (bool, int, float, str)


def _is_number(value: Any) -> bool:
    return isinstance(value, int | float)


def _number(value: Any) -> int | float:
    if not _is_number(value):
        raise ExpressionEvaluationError(f"expected a number, got {type(value).__name__}")
    return value


def _compile_constant(node: ast.Constant) -> Evaluator:
    value = node.value
    if not isinstance(value, _CONSTANT_TYPES):
        raise UnsafeExpressionError(f"constant {value!r} is not allowed")
    return lambda _context: value


def _compile_name(node: ast.Name, allowed: Collection[str]) -> Evaluator:
    name = node.id
    if name.startswith("__"):
        raise UnsafeExpressionError(f"dunder name '{name}' is not allowed")
    if name not in allowed:
        raise UnsafeExpressionError(f"unknown name '{name}'")
    return lambda context: context[name]


def _compile_sequence(node: ast.List | ast.Tuple, allowed: Collection[str]) -> Evaluator:
    items = [_compile(element, allowed) for element in node.elts]
    return lambda context: tuple(item(context) for item in items)


def _compile_unary(node: ast.UnaryOp, allowed: Collection[str]) -> Evaluator:
    operand = _compile(node.operand, allowed)
    match node.op:
        case ast.Not():
            return lambda context: not operand(context)
        case ast.USub():
            return lambda context: -_number(operand(context))
        case ast.UAdd():
            return lambda context: +_number(operand(context))
        case _:
            raise UnsafeExpressionError(f"unary operator '{type(node.op).__name__}' is not allowed")


def _compile_binary(node: ast.BinOp, allowed: Collection[str]) -> Evaluator:
    function = _ARITHMETIC.get(type(node.op))
    if function is None:
        raise UnsafeExpressionError(f"operator '{type(node.op).__name__}' is not allowed")
    left = _compile(node.left, allowed)
    right = _compile(node.right, allowed)

    def evaluate(context: Mapping[str, Any]) -> Any:
        a, b = _number(left(context)), _number(right(context))
        try:
            return function(a, b)
        except ZeroDivisionError as exc:
            raise ExpressionEvaluationError("division by zero") from exc

    return evaluate


def _compile_bool(node: ast.BoolOp, allowed: Collection[str]) -> Evaluator:
    operands = [_compile(value, allowed) for value in node.values]
    match node.op:
        case ast.And():
            return lambda context: all(operand(context) for operand in operands)
        case ast.Or():
            return lambda context: any(operand(context) for operand in operands)
        case _:
            raise UnsafeExpressionError(f"boolean operator '{type(node.op).__name__}' is not allowed")


def _compile_compare(node: ast.Compare, allowed: Collection[str]) -> Evaluator:
    left = _compile(node.left, allowed)
    steps: list[tuple[Callable[[Any, Any], bool], Evaluator]] = []
    for op, comparator in zip(node.ops, node.comparators, strict=True):
        function = _COMPARATORS.get(type(op))
        if function is None:
            raise UnsafeExpressionError(f"comparison '{type(op).__name__}' is not allowed")
        steps.append((function, _compile(comparator, allowed)))

    def evaluate(context: Mapping[str, Any]) -> bool:
        current = left(context)
        for function, comparator in steps:
            other = comparator(context)
            try:
                if not function(current, other):
                    return False
            except TypeError as exc:
                raise ExpressionEvaluationError(str(exc)) from exc
            current = other
        return True

    return evaluate


def _compile(node: ast.AST, allowed: Collection[str]) -> Evaluator:
    match node:
        case ast.Constant():
            return _compile_constant(node)
        case ast.Name(ctx=ast.Load()):
            return _compile_name(node, allowed)
        case ast.List(ctx=ast.Load()) | ast.Tuple(ctx=ast.Load()):
            return _compile_sequence(node, allowed)
        case ast.UnaryOp():
            return _compile_unary(node, allowed)
        case ast.BinOp():
            return _compile_binary(node, allowed)
        case ast.BoolOp():
            return _compile_bool(node, allowed)
        case ast.Compare():
            return _compile_compare(node, allowed)
        case _:
            raise UnsafeExpressionError(f"'{type(node).__name__}' is not allowed in rule expressions")


def _is_boolean_root(node: ast.AST) -> bool:
    if isinstance(node, ast.BoolOp | ast.Compare):
        return True
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.Not):
        return True
    return isinstance(node, ast.Constant) and isinstance(node.value, bool)


@dataclass(frozen=True, slots=True)
class CompiledExpression:
    source: str
    names: frozenset[str]
    _evaluator: Evaluator

    def evaluate(self, context: Mapping[str, Any]) -> bool:
        try:
            return bool(self._evaluator(context))
        except ExpressionEvaluationError:
            raise
        except (TypeError, KeyError, ArithmeticError) as exc:
            raise ExpressionEvaluationError(f"{type(exc).__name__}: {exc}") from exc


def compile_expression(source: str, allowed_names: Collection[str]) -> CompiledExpression:
    """Validate ``source`` against the whitelist and compile it.

    Raises ``UnsafeExpressionError`` for anything that is not a plain boolean condition over
    ``allowed_names``.
    """
    text = source.strip()
    if not text:
        raise UnsafeExpressionError("expression is empty")
    if len(text) > MAX_EXPRESSION_LENGTH:
        raise UnsafeExpressionError(f"expression is longer than {MAX_EXPRESSION_LENGTH} characters")
    try:
        tree = ast.parse(text, mode="eval")
    except SyntaxError as exc:
        raise UnsafeExpressionError(f"invalid syntax: {exc.msg}") from exc
    nodes = list(ast.walk(tree))
    if len(nodes) > MAX_NODES:
        raise UnsafeExpressionError(f"expression is too complex (more than {MAX_NODES} nodes)")
    root = tree.body
    if not _is_boolean_root(root):
        raise UnsafeExpressionError("expression must be a boolean condition (comparison, and/or, not)")
    evaluator = _compile(root, allowed_names)
    names = frozenset(node.id for node in nodes if isinstance(node, ast.Name))
    return CompiledExpression(source=text, names=names, _evaluator=evaluator)
