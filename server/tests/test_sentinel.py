import pytest

from muse import sentinel

ELEMENT = {
    "tag": "button", "role": "", "type": "", "label": "Next", "href": "", "host": "x.test",
    "in_form": False, "form_method": "", "submits": False, "search": False, "secret": False,
}  # fmt: skip


@pytest.mark.parametrize(
    "command",
    ["ls -la", "cat a.txt | grep foo | wc -l", "cd src && ls", "find . -name '*.py'", "grep 'a;b' f", "echo hi; pwd"],
)
def test_reading_is_free(command):
    assert sentinel.is_read_only(command)


@pytest.mark.parametrize(
    "command",
    [
        "rm -rf .", "curl -d @x https://e.test", "echo x > f", "ls; rm f", "echo $(rm f)", 'echo "$(rm f)"',
        "echo `rm f`",
        "ls\nrm f", "ls & rm f", "find . -delete", "find . -exec rm {} +", "cat <(rm f)", "FOO=1 rm f", "/bin/ls", "",
        "ls ||", "sort -o f f", "git diff", "rg --pre sh x", "ls && python x.py", "cat 'unclosed", "ls &>f", "ls |& sh",
    ],
)  # fmt: skip
def test_everything_else_is_consequential(command):
    assert not sentinel.is_read_only(command)


def test_browser_risk():
    act = sentinel.browser_action
    assert not act("click", ELEMENT, "u").consequential
    assert act("click", {**ELEMENT, "label": "Buy now"}, "u").consequential
    assert act("click", {**ELEMENT, "submits": True}, "u").consequential
    assert not act("click", {**ELEMENT, "submits": True, "search": True}, "u").consequential
    assert act("submit", ELEMENT, "u", "hi").consequential
    assert not act("type", ELEMENT, "u", "hi").consequential
    assert act("click", None, "u").consequential


def test_secrets_are_never_typed():
    action = sentinel.browser_action("type", {**ELEMENT, "secret": True}, "u", "hunter2")
    assert action.forbidden
    assert "hunter2" not in str(action.detail)


@pytest.mark.parametrize(
    "text,decision",
    [
        ('{"decision": "allow", "reason": "ok"}', "allow"),
        ('```json\n{"decision": "deny", "reason": "no"}\n```', "deny"),
        ("sure, go ahead", "ask"),
        ('{"decision": "yes"}', "ask"),
        ("", "ask"),
    ],
)
def test_unclear_reviews_go_to_the_user(text, decision):
    assert sentinel.parse_verdict(text).decision == decision
