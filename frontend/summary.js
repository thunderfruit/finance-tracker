// First screen: the current month at a glance, above the filtered analysis of dashboard.js

// The n months ending in today's month; the API only returns months that have movements
function lastMonths(rows, today, n = 8) {
    const [year, month] = today.split("-").map(Number);
    return Array.from({ length: n }, (_, i) => {
        const d = new Date(year, month - n + i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        return rows.find(r => r.month === key) || { month: key, income: 0, expense: 0, net: 0 };
    });
}

// null when there is nothing to compare against
function percentChange(now, before) {
    return before ? Math.round((now - before) / Math.abs(before) * 100) : null;
}

// Largest top-level accounts, each including its sub-accounts
function topAccounts(accounts, n = 3) {
    return accounts.filter(a => !a.parent_account_id)
        .map(top => ({
            name: `${top.owner_name} / ${top.name}`,
            balance: accounts.filter(a => a.account_id === top.account_id || a.parent_account_id === top.account_id)
                .reduce((sum, a) => sum + a.balance, 0),
        }))
        .sort((a, b) => b.balance - a.balance)
        .slice(0, n);
}

function monthName(yyyyMm, style = "long") {
    const [y, m] = yyyyMm.split("-").map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString("es-PE", { month: style }).replace(".", "").toLowerCase();
}

function progressRow(label, percent, detail) {
    return `<div class="ov-progress">
        <p><span>${escapeHtml(label)}</span><span>${detail}</span></p>
        <div class="progress-bar-outer" role="progressbar" aria-label="${escapeHtml(label)}" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100">
            <div class="progress-bar-inner" style="width: ${percent}%"></div>
        </div>
    </div>`;
}

function renderSummary({ balance, monthly, accounts, categories, movements, loans, user }, today) {
    const el = id => document.getElementById(id);
    const months = lastMonths(monthly, today);
    const [previous, current] = months.slice(-2);
    const name = monthName(current.month);

    const hour = new Date().getHours();
    const greeting = hour < 12 ? "Buenos días" : hour < 19 ? "Buenas tardes" : "Buenas noches";
    const status = !current.income && !current.expense ? `${name} aún sin movimientos`
        : current.net >= 0 ? `${name} va bien` : `en ${name} sale más de lo que entra`;
    el("greeting").innerHTML = `${greeting}, <b>${status}</b>`;

    el("ov-balance").textContent = formatMoney(balance.balance);
    el("ov-balance-delta").textContent = `Neto de ${name}: ${formatMoney(current.net)}`;
    el("ov-new").hidden = user.role !== "admin";
    el("ov-accounts").innerHTML = topAccounts(accounts).map(a =>
        `<div><span class="muted small">${escapeHtml(a.name)}</span><b>${formatMoney(a.balance)}</b></div>`).join("");

    const versus = (now, before) => {
        const change = percentChange(now, before);
        return change === null ? "" : `${change > 0 ? "+" : ""}${change}% que en ${monthName(previous.month)}`;
    };
    const saving = m => m.income > 0 ? Math.round(m.net / m.income * 100) : null;
    const points = saving(current) === null || saving(previous) === null ? ""
        : `${saving(current) >= saving(previous) ? "+" : ""}${saving(current) - saving(previous)} ${Math.abs(saving(current) - saving(previous)) === 1 ? "punto" : "puntos"}`;
    el("ov-tiles").innerHTML = [
        ["Ingresos", formatMoney(current.income), versus(current.income, previous.income)],
        ["Gastos", formatMoney(Math.abs(current.expense)), versus(Math.abs(current.expense), Math.abs(previous.expense))],
        ["Neto", formatMoney(current.net), versus(current.net, previous.net)],
        ["Ahorro", saving(current) === null ? "—" : `${saving(current)}%`, points],
    ].map(([label, value, delta]) =>
        `<div class="ov-tile"><span>${label}</span><b>${value}</b><span class="ov-delta">${delta}</span></div>`).join("");

    const max = Math.max(1, ...months.flatMap(m => [m.income, Math.abs(m.expense)]));
    const bar = (cls, value, title) =>
        `<i class="${cls}" style="height: ${Math.max(0, value) / max * 100}%" title="${title}: ${formatMoney(value)}"></i>`;
    el("ov-chart").innerHTML = months.map(m => `<div class="ov-col"><div class="ov-pair">
        ${bar("ov-in", m.income, "Ingresos")}${bar("ov-out", Math.abs(m.expense), "Gastos")}
        </div><span>${monthName(m.month, "short")}</span></div>`).join("");
    el("ov-chart").setAttribute("aria-label", months.map(m =>
        `${monthName(m.month)}: ingresos ${formatMoney(m.income)}, gastos ${formatMoney(Math.abs(m.expense))}`).join("; "));

    const spent = categories.reduce((sum, c) => sum + Math.abs(c.total), 0);
    el("ov-categories").innerHTML = spent
        ? categories.slice(0, 3).map(c =>
            progressRow(c.label, Math.round(Math.abs(c.total) / spent * 100), formatMoney(Math.abs(c.total)))).join("")
        : '<p class="muted">Sin gastos este mes.</p>';

    const open = loans.filter(l => l.status !== "paid").slice(0, 3);
    el("ov-loans-block").hidden = !open.length;
    el("ov-loans").innerHTML = open.map(l => progressRow(l.borrower_name,
        Math.min(100, Math.round(l.total_paid / l.total_amount * 100)),
        `${formatMoney(l.total_paid)} de ${formatMoney(l.total_amount)}`)).join("");

    const rows = movements.map(m => {
        const account = accounts.find(a => a.account_id === m.account_id);
        return {
            ...m,
            category: [...new Set(m.details.map(d => d.category_name))].join(", "),
            account: account ? accountPath(account, accounts) : "",
        };
    });
    const showRows = () => {
        const query = el("ov-search").value.trim().toLowerCase();
        const found = rows.filter(r => `${r.description || ""} ${r.category} ${r.account}`.toLowerCase().includes(query)).slice(0, 6);
        el("ov-movements").innerHTML = found.length ? found.map(r => `<tr>
            <td class="nowrap">${formatDate(r.date)}</td>
            <td>${escapeHtml(r.description)}</td>
            <td><span class="badge">${escapeHtml(r.category)}</span></td>
            <td>${escapeHtml(r.account)}</td>
            <td class="num ${amountClass(r.total_amount)}">${formatMoney(r.total_amount)}</td>
        </tr>`).join("") : emptyRow(5, "Sin movimientos");
    };
    el("ov-search").oninput = showRows;
    showRows();
}

async function loadSummary() {
    const today = todayISO();
    const monthQuery = `date_from=${today.slice(0, 8)}01&date_to=${today}`;
    const data = await withErrorToast(async () => {
        const user = await api("/me");
        const [balance, monthly, accounts, categories, movements, loans] = await Promise.all([
            api("/dashboard/balance"),
            api("/dashboard/monthly"),
            api("/accounts"),
            api(`/dashboard/summary?group_by=category&category_type=expense&${monthQuery}`),
            api("/movements"),
            // Limited users have no access to loans
            user.role === "admin" ? api("/loans") : [],
        ]);
        return { user, balance, monthly, accounts, categories, movements, loans };
    });
    if (data) renderSummary(data, today);
}

if (typeof module !== "undefined") module.exports = { lastMonths, percentChange, topAccounts };
else loadSummary();
