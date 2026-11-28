setupCrudPage({
    resource: "/periods",
    idField: "period_id",
    label: "período",
    columns: 5,
    readForm: () => ({
        name: document.getElementById("period_name").value.trim(),
        start_date: document.getElementById("period_start").value,
        end_date: document.getElementById("period_end").value,
        description: document.getElementById("period_description").value.trim() || null,
    }),
    fillForm: p => {
        document.getElementById("period_name").value = p.name;
        setDateValue("period_start", p.start_date);
        setDateValue("period_end", p.end_date);
        document.getElementById("period_description").value = p.description || "";
    },
    renderRow: p => `
        <td>${escapeHtml(p.name)}</td>
        <td class="nowrap">${formatDate(p.start_date)}</td>
        <td class="nowrap">${formatDate(p.end_date)}</td>
        <td class="muted">${escapeHtml(p.description)}</td>
    `,
});
