// Shared create / edit / delete flow for the simple maintenance pages
// (categories, catalog, periods, owners and their accounts, workers).
//
// config:
//   resource     API path, e.g. "/categories"
//   idField      id property of each record, e.g. "category_id"
//   label        singular noun for messages, e.g. "categoría"
//   columns      number of table columns (for the empty row)
//   readForm()   -> payload object from the form inputs
//   fillForm(r)  puts record r into the form inputs
//   renderRow(r) -> inner <td> cells for record r (escaped)
//   load()       optional, -> Promise<records>; defaults to GET resource
//   afterLoad(r) optional, called with the records after each (re)load
//   prefix       optional, put before the element ids so one page can hold two of these
//                (e.g. "account-" uses #account-crud-form, #account-form-title, ...)
function setupCrudPage(config) {
    const byId = id => document.getElementById((config.prefix || "") + id);
    const form = byId("crud-form");
    const title = byId("form-title");
    const submitBtn = form.querySelector('button[type="submit"]');
    const cancelBtn = byId("cancel-edit");
    const tbody = byId("crud-body");
    const newTitle = title.textContent;
    let editingId = null;
    let records = [];

    function setEditing(record) {
        editingId = record ? record[config.idField] : null;
        title.textContent = record ? `Editar ${config.label}` : newTitle;
        submitBtn.textContent = record ? "Guardar cambios" : "Guardar";
        cancelBtn.hidden = !record;
        form.closest(".card").classList.toggle("editing", !!record);
        if (record) {
            config.fillForm(record);
            form.scrollIntoView({ behavior: "smooth", block: "start" });
            form.querySelector("input, select")?.focus({ preventScroll: true });
        } else {
            form.reset();
        }
    }

    async function load() {
        const data = await withErrorToast(() => (config.load ? config.load() : api(config.resource)));
        if (!data) {
            tbody.innerHTML = emptyRow(config.columns, "No se pudieron cargar los datos");
            return;
        }
        records = data;
        tbody.innerHTML = records.length
            ? records.map(r => `
                <tr data-id="${r[config.idField]}">
                    ${config.renderRow(r)}
                    <td>
                        <div class="actions">
                            <button type="button" class="btn-sm" data-action="edit">Editar</button>
                            <button type="button" class="btn-sm btn-danger" data-action="delete">Eliminar</button>
                        </div>
                    </td>
                </tr>`).join("")
            : emptyRow(config.columns, `Aún no hay registros`);
        config.afterLoad?.(records);
    }

    form.addEventListener("submit", async event => {
        event.preventDefault();
        const isEdit = editingId !== null;
        submitBtn.disabled = true;
        const ok = await withErrorToast(() => api(
            isEdit ? `${config.resource}/${editingId}` : config.resource,
            { method: isEdit ? "PUT" : "POST", body: config.readForm() }
        ));
        submitBtn.disabled = false;
        if (!ok) return;
        toast(isEdit ? "Cambios guardados" : "Registro creado");
        setEditing(null);
        load();
    });

    cancelBtn.addEventListener("click", () => setEditing(null));

    tbody.addEventListener("click", async event => {
        const button = event.target.closest("button[data-action]");
        if (!button) return;
        const id = Number(button.closest("tr").dataset.id);
        const record = records.find(r => r[config.idField] === id);

        if (button.dataset.action === "edit") {
            setEditing(record);
        } else if (button.dataset.action === "delete") {
            if (!confirm(`¿Eliminar "${record.name}"?`)) return;
            const ok = await withErrorToast(() => api(`${config.resource}/${id}`, { method: "DELETE" }));
            if (!ok) return;
            toast("Registro eliminado");
            if (editingId === id) setEditing(null);
            load();
        }
    });

    load();
    return { reload: load };
}
