let repaymentCategories = [];
let accounts = [];

const LOAN_NAME_PATTERN = /loan|pr[eé]stamo/i;

function optionsHtml(items, valueField, labelField, selectedValue) {
    return items.map(item =>
        `<option value="${item[valueField]}"${item[valueField] === selectedValue ? " selected" : ""}>${escapeHtml(item[labelField])}</option>`
    ).join("");
}

function repaymentCategoryOptions() {
    // Prefer a "loan repaid"-like category as the default
    const preferred = repaymentCategories.find(c => LOAN_NAME_PATTERN.test(c.name));
    return optionsHtml(repaymentCategories, "category_id", "name", preferred && preferred.category_id);
}

function renderLoanCard(loan, repayments) {
    const percentage = Math.min(100, (loan.total_paid / loan.total_amount) * 100);
    const isOpen = loan.status === "active" || loan.status === "partially_paid";

    const repaymentItems = repayments.map(r => `
        <li>
            <span>${formatDate(r.date)} · ${escapeHtml(r.category_name)}</span>
            <span class="nowrap">
                ${formatMoney(r.amount)}
                <button type="button" class="btn-icon" data-action="delete-repayment" data-repayment-id="${r.repayment_id}"
                        title="Eliminar pago" aria-label="Eliminar pago">×</button>
            </span>
        </li>
    `).join("");

    return `
        <article class="loan-card" data-loan-id="${loan.loan_id}">
            <div class="loan-card-head">
                <div>
                    <h3>${escapeHtml(loan.borrower_name)}</h3>
                    <div class="muted small">${formatDate(loan.date)} · ${escapeHtml(loan.owner_name)}</div>
                </div>
                <span class="badge badge-${loan.status}">${LOAN_STATUS_LABELS[loan.status] || loan.status}</span>
            </div>
            ${loan.description ? `<div>${escapeHtml(loan.description)}</div>` : ""}
            ${loan.notes ? `<div class="muted small">${escapeHtml(loan.notes)}</div>` : ""}

            <div class="progress-bar-outer" role="progressbar" aria-valuenow="${percentage.toFixed(0)}" aria-valuemin="0" aria-valuemax="100">
                <div class="progress-bar-inner" style="width: ${percentage}%"></div>
            </div>
            <div class="loan-amounts">
                <span>Pagado ${formatMoney(loan.total_paid)} de ${formatMoney(loan.total_amount)}</span>
                <strong>${percentage.toFixed(0)}%</strong>
            </div>
            ${loan.remaining > 0 ? `<div class="small">Saldo pendiente: <strong>${formatMoney(loan.remaining)}</strong></div>` : ""}

            ${repayments.length ? `
                <details>
                    <summary>Pagos (${repayments.length})</summary>
                    <ul class="repayment-list">${repaymentItems}</ul>
                </details>` : ""}

            ${isOpen ? `
                <form class="repayment-form">
                    <input type="number" step="0.01" min="0.01" max="${loan.remaining}" class="repayment-amount"
                           placeholder="Monto" aria-label="Monto del pago" required>
                    <input type="date" class="repayment-date" value="${todayISO()}" aria-label="Fecha del pago" required>
                    <select class="repayment-category" aria-label="Categoría del pago">${repaymentCategoryOptions()}</select>
                    <select class="repayment-account" aria-label="Cuenta que recibe el pago">${optionsHtml(accountTree(accounts).map(a => ({ ...a, path: accountPath(a, accounts) })), "account_id", "path", loan.account_id)}</select>
                    <button type="button" class="btn-sm" data-action="pay-all">Saldar todo</button>
                    <button type="submit" class="btn-primary btn-sm">Registrar pago</button>
                </form>` : ""}

            <div class="actions">
                <button type="button" class="btn-sm btn-danger" data-action="delete-loan">Eliminar préstamo</button>
            </div>
        </article>
    `;
}

async function loadLoans() {
    const container = document.getElementById("loans-list");
    const allLoans = await withErrorToast(() => api("/loans"));
    if (!allLoans) return;
    const ownerId = Number(document.getElementById("filter_owner_id").value);
    const loans = ownerId ? allLoans.filter(l => l.owner_id === ownerId) : allLoans;

    const open = loans.filter(l => l.status !== "paid");
    const pending = open.reduce((sum, l) => sum + l.remaining, 0);
    document.getElementById("loans-summary").textContent =
        `${open.length} préstamo(s) abierto(s) · Por cobrar: ${formatMoney(pending)}`;

    const showPaid = document.getElementById("show_paid").checked;
    const visible = showPaid ? loans : open;
    if (!visible.length) {
        container.innerHTML = `<p class="muted">${loans.length ? "No hay préstamos pendientes." : "Aún no hay préstamos registrados."}</p>`;
        return;
    }

    const repayments = await withErrorToast(() =>
        Promise.all(visible.map(l => api(`/loans/${l.loan_id}/repayments`)))
    );
    if (!repayments) return;
    container.innerHTML = visible.map((loan, i) => renderLoanCard(loan, repayments[i])).join("");
    initDateInputs(container);
}

async function addRepayment(card) {
    const loanId = card.dataset.loanId;
    const amount = parseFloat(card.querySelector(".repayment-amount").value);
    if (isNaN(amount) || amount <= 0) {
        toast("Ingresa un monto válido", "error");
        return;
    }
    if (!card.querySelector(".repayment-category").value) {
        toast("Crea primero una categoría de ingreso o transferencia para registrar pagos", "error");
        return;
    }

    const result = await withErrorToast(() => api(`/loans/${loanId}/repayments`, {
        method: "POST",
        body: {
            category_id: Number(card.querySelector(".repayment-category").value),
            account_id: Number(card.querySelector(".repayment-account").value),
            amount,
            date: card.querySelector(".repayment-date").value,
            description: "Pago",
        },
    }));
    if (!result) return;
    toast(result.status === "paid" ? "Préstamo saldado" : "Pago registrado");
    loadLoans();
}

async function handleLoanSubmit(event) {
    event.preventDefault();
    const payload = {
        account_id: Number(document.getElementById("loan_account_id").value),
        category_id: Number(document.getElementById("loan_category_id").value),
        borrower_name: document.getElementById("borrower_name").value.trim(),
        total_amount: parseFloat(document.getElementById("total_amount").value),
        date: document.getElementById("loan_date").value,
        description: document.getElementById("loan_description").value.trim() || null,
        notes: document.getElementById("loan_notes").value.trim() || null,
    };

    const result = await withErrorToast(() => api("/loans", { method: "POST", body: payload }));
    if (!result) return;
    toast("Préstamo creado");
    document.getElementById("loan-form").reset();
    resetLoanFormDefaults();
    loadLoans();
}

const loansList = document.getElementById("loans-list");

loansList.addEventListener("submit", event => {
    event.preventDefault();
    addRepayment(event.target.closest(".loan-card"));
});

loansList.addEventListener("click", async event => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const card = button.closest(".loan-card");
    const loanId = card.dataset.loanId;

    if (button.dataset.action === "pay-all") {
        const amountInput = card.querySelector(".repayment-amount");
        amountInput.value = amountInput.max;
        amountInput.focus();
    } else if (button.dataset.action === "delete-repayment") {
        if (!confirm("¿Eliminar este pago?")) return;
        const ok = await withErrorToast(() =>
            api(`/loans/${loanId}/repayments/${button.dataset.repaymentId}`, { method: "DELETE" }));
        if (ok) { toast("Pago eliminado"); loadLoans(); }
    } else if (button.dataset.action === "delete-loan") {
        if (!confirm("¿Eliminar este préstamo y todos sus pagos?")) return;
        const ok = await withErrorToast(() => api(`/loans/${loanId}`, { method: "DELETE" }));
        if (ok) { toast("Préstamo eliminado"); loadLoans(); }
    }
});

document.getElementById("loan-form").addEventListener("submit", handleLoanSubmit);
document.getElementById("show_paid").addEventListener("change", loadLoans);
document.getElementById("filter_owner_id").addEventListener("change", loadLoans);

let loanCategories = [];

function resetLoanFormDefaults() {
    setDateValue("loan_date", todayISO());
    const preferred = loanCategories.find(c => LOAN_NAME_PATTERN.test(c.name));
    if (preferred) document.getElementById("loan_category_id").value = preferred.category_id;
}

async function init() {
    const data = await withErrorToast(() => Promise.all([api("/owners"), api("/categories"), api("/accounts")]));
    if (data) {
        const [owners, categories] = data;
        accounts = data[2];
        fillSelect("filter_owner_id", owners, "owner_id", "name", "Todos");
        // The loan's owner is its account's owner
        fillSelect("loan_account_id", accountTree(accounts), "account_id", a => accountPath(a, accounts));
        // Lending is an outflow (expense or transfer); a repayment is an inflow (income or transfer)
        loanCategories = categories.filter(c => c.type !== "income");
        repaymentCategories = categories.filter(c => c.type !== "expense");
        fillCategorySelect("loan_category_id", loanCategories);
    }
    resetLoanFormDefaults();
    loadLoans();
}

init();
