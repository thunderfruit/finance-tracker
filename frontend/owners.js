let accountsCrud = null;

setupCrudPage({
    resource: "/owners",
    idField: "owner_id",
    label: "propietario",
    columns: 3,
    readForm: () => ({
        name: document.getElementById("owner_name").value.trim(),
        description: document.getElementById("owner_description").value.trim() || null,
    }),
    fillForm: o => {
        document.getElementById("owner_name").value = o.name;
        document.getElementById("owner_description").value = o.description || "";
    },
    renderRow: o => `
        <td>${escapeHtml(o.name)}</td>
        <td class="muted">${escapeHtml(o.description)}</td>
    `,
    afterLoad: owners => {
        fillSelect("account_owner_id", owners, "owner_id", "name");
        accountsCrud?.reload(); // a renamed owner shows up with the new name in the accounts table
    },
});

fillSelect(
    "account_type",
    Object.entries(ACCOUNT_TYPE_LABELS).map(([value, label]) => ({ value, label })),
    "value", "label"
);

// Accounts are listed as a tree: owner, then each account with its sub-accounts indented.
// The owner's name is shown only on its first account, so each owner reads as a group.
let lastOwnerId = null;
let allAccounts = [];

// A sub-account goes inside a top-level account of the same owner
function syncParentOptions(editing = null) {
    const ownerId = Number(document.getElementById("account_owner_id").value);
    const parents = allAccounts.filter(a => a.owner_id === ownerId && !a.parent_account_id
        && a.account_id !== editing?.account_id);
    fillSelect("account_parent_id", parents, "account_id", "name", "— Ninguna (cuenta propia) —");
}

document.getElementById("account_owner_id").addEventListener("change", () => syncParentOptions());

// Balance of an account plus its sub-accounts
function totalWithChildren(account) {
    return allAccounts.filter(a => a.parent_account_id === account.account_id)
        .reduce((sum, a) => sum + a.balance, account.balance);
}

accountsCrud = setupCrudPage({
    prefix: "account-",
    resource: "/accounts",
    idField: "account_id",
    label: "cuenta",
    columns: 6,
    load: async () => {
        const accounts = await api("/accounts");
        const total = accounts.reduce((sum, a) => sum + a.balance, 0);
        document.getElementById("accounts-summary").textContent =
            accounts.length ? `Saldo total: ${formatMoney(total)}` : "";
        lastOwnerId = null;
        allAccounts = accounts;
        syncParentOptions();
        return accountTree(accounts);
    },
    readForm: () => ({
        owner_id: Number(document.getElementById("account_owner_id").value),
        parent_account_id: Number(document.getElementById("account_parent_id").value) || null,
        name: document.getElementById("account_name").value.trim(),
        type: document.getElementById("account_type").value,
        description: document.getElementById("account_description").value.trim() || null,
    }),
    fillForm: a => {
        document.getElementById("account_owner_id").value = a.owner_id;
        syncParentOptions(a);
        document.getElementById("account_parent_id").value = a.parent_account_id || "";
        document.getElementById("account_name").value = a.name;
        document.getElementById("account_type").value = a.type;
        document.getElementById("account_description").value = a.description || "";
    },
    renderRow: a => {
        const ownerCell = a.owner_id === lastOwnerId ? "" : `<strong>${escapeHtml(a.owner_name)}</strong>`;
        lastOwnerId = a.owner_id;
        const hasChildren = allAccounts.some(c => c.parent_account_id === a.account_id);
        const balance = hasChildren ? totalWithChildren(a) : a.balance;
        return `
            <td>${ownerCell}</td>
            <td${a.parent_account_id ? ' class="nested"' : ""}>${escapeHtml(a.name)}</td>
            <td><span class="badge">${ACCOUNT_TYPE_LABELS[a.type] || escapeHtml(a.type)}</span></td>
            <td class="muted">${escapeHtml(a.description)}</td>
            <td class="num ${amountClass(balance)}"${hasChildren ? ' title="Incluye sus subcuentas"' : ""}>
                ${hasChildren ? `<strong>${formatMoney(balance)}</strong>` : formatMoney(balance)}
            </td>
        `;
    },
});
