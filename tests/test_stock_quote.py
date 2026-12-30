"""Stock prices, out loud.

"Pull up the stock market" used to mean read_page on a finance site. The
stock_quote tool asks the market-data endpoint for the numbers directly. These
tests pin that it never invents a figure, that names and plain phrases resolve,
and that the tool is wired into every list a new tool has to be on.
"""

import asyncio
import importlib
import time

import pytest


@pytest.fixture
def server(monkeypatch, tmp_path):
    monkeypatch.setenv("JARVIS_DATA_DIR", str(tmp_path / "data"))
    import data_paths
    importlib.reload(data_paths)
    import server as server_module
    importlib.reload(server_module)
    return server_module


def _meta(symbol, price, prev, name=None, open_now=True):
    now = time.time()
    period = ({"start": now - 3600, "end": now + 3600} if open_now
              else {"start": now - 7200, "end": now - 3600})
    return {"symbol": symbol, "regularMarketPrice": price,
            "chartPreviousClose": prev, "currency": "USD",
            "shortName": name or symbol, "regularMarketTime": now - 60,
            "currentTradingPeriod": {"regular": period}}


def _fake_service(server, monkeypatch, metas, search=None, calls=None):
    async def fake_get(client, url, params):
        if calls is not None:
            calls.append(url)
        if url == server._STOCK_SEARCH_URL:
            sym = (search or {}).get(params["q"].lower())
            return {"quotes": [{"symbol": sym, "quoteType": "EQUITY"}]} if sym else {"quotes": []}
        sym = url.rsplit("/", 1)[1]
        m = metas.get(sym)
        return {"chart": {"result": [{"meta": m}]}} if m else None
    monkeypatch.setattr(server, "_stock_get", fake_get)


def test_it_is_wired_into_every_list(server):
    import brain
    assert "stock_quote" in server.TOOL_HANDLERS
    assert "mcp__jarvis__stock_quote" in brain.ALLOWED_TOOLS
    assert "stock_quote" not in server.ACTING_TOOLS
    assert "stock_quote" in server.TAINTING_TOOLS


def test_a_ticker_is_spoken_with_its_move(server, monkeypatch):
    _fake_service(server, monkeypatch, {"AAPL": _meta("AAPL", 241.30, 238.45, "Apple Inc.")})
    out = asyncio.run(server.tool_stock_quote({"symbols": ["aapl"]}))
    assert "Apple Inc. (AAPL): $241.30, up $2.85 (1.20%) today" in out
    assert "market open" in out
    assert "advice" in out


def test_empty_means_the_whole_market(server, monkeypatch):
    _fake_service(server, monkeypatch, {
        "^GSPC": _meta("^GSPC", 6000.0, 6030.0), "^DJI": _meta("^DJI", 44000.0, 43900.0),
        "^IXIC": _meta("^IXIC", 20000.0, 20000.0)})
    out = asyncio.run(server.tool_stock_quote({}))
    assert "S&P 500 (^GSPC): 6,000.00, down 30.00 points (0.50%) today" in out
    assert "Dow Jones (^DJI)" in out and "up 100.00 points" in out
    assert "Nasdaq (^IXIC): 20,000.00, flat today" in out


def test_plain_names_resolve(server, monkeypatch):
    _fake_service(server, monkeypatch, {"HD": _meta("HD", 400.0, 396.0, "Home Depot"),
                                        "^DJI": _meta("^DJI", 44000.0, 44000.0)},
                  search={"home depot": "HD"})
    out = asyncio.run(server.tool_stock_quote({"symbols": ["Home Depot", "the Dow"]}))
    assert "Home Depot (HD): $400.00" in out
    assert "Dow Jones (^DJI)" in out


def test_closed_market_says_so(server, monkeypatch):
    _fake_service(server, monkeypatch, {"TSLA": _meta("TSLA", 300.0, 310.0, open_now=False)})
    out = asyncio.run(server.tool_stock_quote({"symbols": ["TSLA"]}))
    assert "market closed, as of" in out


def test_no_answer_is_never_a_number(server, monkeypatch):
    _fake_service(server, monkeypatch, {})
    out = asyncio.run(server.tool_stock_quote({"symbols": ["NOPE"]}))
    assert "could not get prices" in out
    assert "$" not in out


def test_a_missing_symbol_is_named_not_guessed(server, monkeypatch):
    _fake_service(server, monkeypatch, {"AAPL": _meta("AAPL", 1.0, 1.0)})
    out = asyncio.run(server.tool_stock_quote({"symbols": ["AAPL", "ZZZZZ"]}))
    assert "No price came back for: ZZZZZ" in out


def test_it_asks_for_at_most_eight(server, monkeypatch):
    calls = []
    _fake_service(server, monkeypatch, {}, calls=calls)
    asyncio.run(server.tool_stock_quote({"symbols": [f"S{i}" for i in range(20)]}))
    charts = [c for c in calls if c != server._STOCK_SEARCH_URL]
    assert len(set(charts)) == 8


def test_morning_briefing_is_wired_and_honest(server, monkeypatch):
    import brain
    assert "morning_briefing" in server.TOOL_HANDLERS
    assert "mcp__jarvis__morning_briefing" in brain.ALLOWED_TOOLS
    assert "morning_briefing" in server.TAINTING_TOOLS
    _fake_service(server, monkeypatch, {
        "^GSPC": _meta("^GSPC", 6000.0, 6030.0), "^DJI": _meta("^DJI", 44000.0, 43900.0),
        "^IXIC": _meta("^IXIC", 20000.0, 20000.0), "HD": _meta("HD", 400.0, 396.0, "Home Depot")})
    monkeypatch.setattr(server, "_fetch_weather_string_sync", lambda: None)
    monkeypatch.setenv("JARVIS_WATCHLIST", "HD")
    monkeypatch.setenv("USER_NAME", "Alex")
    out = asyncio.run(server.tool_morning_briefing({}))
    assert out.startswith("Good ") and "Alex" in out
    assert "no reading came back" in out          # missing weather is said, not invented
    assert "S&P 500 (^GSPC)" in out and "Home Depot (HD)" in out
    assert "no calendar is connected" in out
    assert out.count("Prices may be delayed") == 0


def test_heard_names_become_jarvis(server):
    assert server.apply_speech_corrections("hey Marie what's up") == "hey JARVIS what's up"
    assert server.apply_speech_corrections("Jervis, brief me") == "JARVIS, brief me"
