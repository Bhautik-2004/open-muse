import pytest
from test_app import finished, make, say

from muse import charts, prompts

SALES = (
    '{"kind": "bar", "title": "Sales", "labels": ["Jan", "Feb"], "series": [{"name": "Sales", "values": [120, 180]}]'
)


def test_numbers_as_tables_and_small_models_write_them():
    given = [1200, "1,200", "$1,200.50", "45%", "(300)", "", "n/a", None, float("nan"), "\u2212500", 2.0]
    assert [charts.number(v) for v in given] == [1200, 1200, 1200.5, 45, -300, None, None, None, None, -500, 2]
    for bad in ("twelve", {"v": 1}, 1e300):
        with pytest.raises(charts.ChartError):
            charts.number(bad)


def test_forgives_what_can_only_mean_one_thing():
    chart = charts.build("bar", "T", '["a", "b"]', [1, "2"])
    assert chart["labels"] == ["a", "b"] and chart["series"] == [{"name": "", "values": [1, 2]}]


@pytest.mark.parametrize(
    "kind, labels, series, says",
    [
        ("radar", ["a"], [1], "kind must be"),
        ("bar", [], [], "at least one"),
        ("bar", ["a", "b"], [{"name": "x", "values": [1]}], "1 values for 2 labels"),
        ("bar", ["a"], [{"name": "x", "data": [1]}], "looks like"),
        ("bar", ["a"], [[1]], "looks like"),
        ("bar", ["a"], [None], "not|number|no values"),
        ("bar", "a, b", [1, 2], "must be a list"),
        ("line", ["a"] * 201, [0] * 201, "Group them"),
        ("bar", ["a"], [{"name": str(i), "values": [1]} for i in range(7)], "Up to 6"),
        ("pie", ["a", "b"], [1, -2], "negative"),
        ("pie", ["a", "b"], [0, 0], "parts of a whole"),
        ("pie", ["a"], [{"name": "x", "values": [1]}, {"name": "y", "values": [1]}], "one series"),
    ],
)
def test_says_what_to_change(kind, labels, series, says):
    with pytest.raises(charts.ChartError, match=says):
        charts.build(kind, "T", labels, series)


def test_points_out_a_value_that_hides_the_others():
    labels = [str(i) for i in range(1, 9)]
    odd = charts.build("bar", "Purchases", labels, [2500, 1200, 3500, 2500, -500, 0, 500, 999999])
    assert 'The value at "8"' in charts.advice(odd)
    assert charts.advice(charts.build("bar", "T", labels, [5, 9, 7, 8, 30, 6, 7, 8])) == ""


async def test_chart_lands_in_the_chat(api, llm, until):
    _, _, c = await make(api, llm)
    await say(api, c, f'CALL show_chart {SALES}, "unit": "$"}}')
    await until(finished(c))
    message = (await api.get(f"/api/conversations/{c['id']}/messages")).json()[-1]
    chart = next(p for p in message["parts"] if p["type"] == "chart")
    assert chart["series"][0]["values"] == [120, 180] and chart["unit"] == "$"
    assert next(p for p in message["parts"] if p["type"] == "tool")["status"] == "done"
    assert "Feb: $180" in prompts.plain_text(message)


async def test_wrong_chart_is_explained_to_the_bot(api, llm, until):
    _, _, c = await make(api, llm)
    await say(api, c, f"CALL show_chart {SALES.replace('[120, 180]', '[120]')}}}")
    await until(finished(c))
    message = (await api.get(f"/api/conversations/{c['id']}/messages")).json()[-1]
    assert not any(p["type"] == "chart" for p in message["parts"])
    assert "1 values for 2 labels" in message["parts"][0]["output"]
