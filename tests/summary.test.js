const test = require("node:test");
const assert = require("node:assert");
const { lastMonths, percentChange, topAccounts } = require("../frontend/summary.js");

test("last months fill the gaps with zeros and cross the year", () => {
    const rows = [{ month: "2026-12", income: 5, expense: -2, net: 3 }];
    const out = lastMonths(rows, "2027-02-10", 3);
    assert.deepStrictEqual(out.map(m => m.month), ["2026-12", "2027-01", "2027-02"]);
    assert.strictEqual(out[0].net, 3);
    assert.deepStrictEqual(out[2], { month: "2027-02", income: 0, expense: 0, net: 0 });
});

test("percent change has no value without a base", () => {
    assert.strictEqual(percentChange(110, 100), 10);
    assert.strictEqual(percentChange(50, 0), null);
    assert.strictEqual(percentChange(-50, -100), 50);
});

test("sub-account balances count inside their parent", () => {
    const accounts = [
        { account_id: 1, parent_account_id: null, name: "a", owner_name: "x", balance: 10 },
        { account_id: 2, parent_account_id: 1, name: "sub", owner_name: "x", balance: 5.5 },
        { account_id: 3, parent_account_id: null, name: "b", owner_name: "y", balance: 12 },
    ];
    assert.deepStrictEqual(topAccounts(accounts, 2), [{ name: "x / a", balance: 15.5 }, { name: "y / b", balance: 12 }]);
});
