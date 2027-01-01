'use strict';

window.SoCoSchoolWorkflows = (() => {
  const app = () => window.SoCoApp;
  const api = () => window.SoCoAPI;

  function options(entries, selected, label) {
    const { esc } = app();
    return entries.map((entry) => `<option value="${entry.id}" ${String(entry.id) === String(selected) ? 'selected' : ''}>${esc(entry[label])}</option>`).join('');
  }

  function pagination(route, params, more) {
    const page = Math.max(1, Number(params.get('page')) || 1);
    if (page === 1 && !more) return '';
    const href = (n) => {
      const next = new URLSearchParams(params);
      next.set('page', n);
      return '#' + route + '?' + next;
    };
    return `<div class="card-body actions-row">
      ${page > 1 ? `<a class="btn btn-outline btn-sm" href="${href(page - 1)}">Previous</a>` : ''}
      <span>Page ${page}</span>
      ${more ? `<a class="btn btn-outline btn-sm" href="${href(page + 1)}">Next</a>` : ''}
    </div>`;
  }

  function bindFilter(root, route) {
    root.querySelector('.workflow-filters').addEventListener('submit', (event) => {
      event.preventDefault();
      const query = new URLSearchParams(new FormData(event.currentTarget));
      query.delete('page');
      window.location.hash = route + '?' + query;
    });
  }

  async function renderRoster(root, user, params) {
    const { esc, fmtDate, todayIso, toast, badge } = app();
    const data = await api().get('/api/roster?' + params);
    const schoolId = params.get('school_id') || '0';
    const mode = params.get('mode') || 'roster';
    root.innerHTML = `
      <div class="stats-grid">
        <div class="stat-card"><div class="stat-label">Active strength</div><div class="stat-value">${data.totals.active}</div></div>
        <div class="stat-card"><div class="stat-label">Dated admissions in period</div><div class="stat-value">${data.totals.admissions}</div></div>
        <div class="stat-card"><div class="stat-label">Withdrawals and TCs in period</div><div class="stat-value">${data.totals.withdrawals}</div></div>
      </div>
      <div class="card">
        <div class="card-header"><h2 class="card-title">Roster and enrollment history</h2></div>
        <form class="card-body form-grid-3 workflow-filters">
          <div class="form-group"><label>School<select name="school_id" class="roster-school"><option value="0">All accessible schools</option>${options(data.schools, schoolId, 'school_name')}</select></label></div>
          <div class="form-group"><label>Class<select name="class_id" class="roster-class"><option value="0">All classes</option></select></label></div>
          <div class="form-group"><label>View<select name="mode">
            <option value="roster" ${mode === 'roster' ? 'selected' : ''}>Roster</option>
            <option value="admissions" ${mode === 'admissions' ? 'selected' : ''}>New admissions</option>
            <option value="withdrawals" ${mode === 'withdrawals' ? 'selected' : ''}>Withdrawals and TCs</option>
          </select></label></div>
          <div class="form-group"><label>From<input type="date" name="from" value="${esc(params.get('from'))}"></label></div>
          <div class="form-group"><label>To<input type="date" name="to" value="${esc(params.get('to'))}"></label></div>
          <div class="form-group"><label>Student search<input type="search" name="q" maxlength="100" value="${esc(params.get('q'))}"></label></div>
          <div><button class="btn btn-primary">Apply filters</button></div>
        </form>
        <div class="table-wrap">${data.students.length ? `<table class="data-table">
          <thead><tr><th>Student</th><th>School / Class</th><th>Actual admission</th><th>Enrollment</th><th>Leaving date / TC</th></tr></thead>
          <tbody>${data.students.map((s) => `<tr>
            <td><strong>${esc(s.student_name)}</strong><div class="small text-muted">${esc(s.admission_no)}</div></td>
            <td>${esc(s.school_name)}<div class="small text-muted">${esc(mode === 'admissions' ? s.admission_class : s.class_name)}${mode === 'admissions' ? '' : ' / ' + esc(s.section_name)}</div></td>
            <td>${fmtDate(s.admission_date, 'Date unknown')}
              ${data.editableSchools.includes(s.school_id) ? `<button class="btn btn-outline btn-sm js-admission-edit" type="button"
                  data-student="${s.id}" data-school="${s.school_id}" data-date="${esc(s.admission_date)}">${s.admission_date ? 'Edit date' : 'Record date'}</button>` : ''}</td>
            <td>${badge(s.exit_date ? s.exit_reason : 'Active')}</td>
            <td>${fmtDate(s.exit_date)}${s.tc_number ? ' · TC ' + esc(s.tc_number) : ''}</td>
          </tr>`).join('')}</tbody></table>` : '<div class="empty-state">No students match these filters.</div>'}</div>
        ${pagination('roster', params, data.more)}
      </div>
      <dialog class="card withdrawal-dialog admission-dialog"><form class="card-body">
        <h2 class="card-title">Record actual admission</h2>
        <div class="form-group"><label>Admission date<input type="date" name="admission_date" max="${todayIso()}" required></label></div>
        <div class="actions-row"><button class="btn btn-primary">Save date</button><button class="btn btn-outline js-close" type="button">Cancel</button></div>
      </form></dialog>
      ${user.role === 'admin' && Number(schoolId) > 0 ? '<div id="coordinatorPanel"></div>' : ''}`;
    bindFilter(root, 'roster');
    const schoolSelect = root.querySelector('.roster-school');
    const classSelect = root.querySelector('.roster-class');
    const updateClasses = (classId) => {
      const schools = new Map(data.schools.map((school) => [school.id, school.school_name]));
      const classes = data.classes.filter((entry) => !Number(schoolSelect.value) || String(entry.school_id) === schoolSelect.value);
      classSelect.innerHTML = '<option value="0">All classes</option>' + options(classes.map((entry) => ({
        ...entry, label: !Number(schoolSelect.value) ? schools.get(entry.school_id) + ' / ' + entry.class_name : entry.class_name
      })), classId, 'label');
    };
    updateClasses(params.get('class_id') || '0');
    schoolSelect.addEventListener('change', () => updateClasses('0'));
    const dialog = root.querySelector('.admission-dialog');
    const admission = dialog.querySelector('form');
    let target;
    for (const button of root.querySelectorAll('.js-admission-edit')) {
      button.addEventListener('click', () => {
        target = '/api/schools/' + Number(button.dataset.school) + '/students/' + Number(button.dataset.student) + '/admission';
        admission.elements.admission_date.value = button.dataset.date;
        dialog.showModal();
      });
    }
    dialog.querySelector('.js-close').addEventListener('click', () => dialog.close());
    admission.addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = admission.querySelector('button');
      submit.disabled = true;
      try {
        await api().put(target, { admission_date: admission.elements.admission_date.value });
        dialog.close();
        toast('Actual admission date saved.');
        await renderRoster(root, user, params);
      } catch (err) { toast(err.message, 'error'); }
      finally { submit.disabled = false; }
    });
    const coordinatorPanel = root.querySelector('#coordinatorPanel');
    if (coordinatorPanel) await renderCoordinators(coordinatorPanel, Number(schoolId));
  }

  async function renderCoordinators(root, schoolId) {
    const { esc, toast, badge } = app();
    const route = '/api/schools/' + schoolId + '/coordinators';
    const { coordinators } = await api().get(route);
    root.innerHTML = `<div class="card">
      <div class="card-header"><h2 class="card-title">School uniform coordinators</h2></div>
      <form class="card-body form-grid-3">
        <div class="form-group"><label>Name<input name="full_name" maxlength="120" required></label></div>
        <div class="form-group"><label>Username<input name="username" maxlength="50" required></label></div>
        <div class="form-group"><label>Email<input type="email" name="email" maxlength="150" required></label></div>
        <div class="form-group"><label>Initial password<input type="password" name="password" minlength="12" maxlength="128" autocomplete="new-password" required></label></div>
        <div><button class="btn btn-primary">Create coordinator</button></div>
      </form>
      ${coordinators.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Name</th><th>Username</th><th>Status</th><th>Access</th></tr></thead><tbody>
      ${coordinators.map((item) => `<tr><td>${esc(item.full_name)}</td><td>${esc(item.username)}</td><td>${badge(item.is_active ? 'Active' : 'Inactive')}</td>
      <td><button type="button" class="btn btn-outline btn-sm js-coordinator-status" data-id="${item.id}" data-activate="${!item.is_active}">${item.is_active ? 'Deactivate' : 'Activate'}</button></td></tr>`).join('')}
      </tbody></table></div>` : ''}
    </div>`;
    root.querySelector('form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = event.currentTarget.querySelector('button');
      submit.disabled = true;
      try {
        await api().post(route, Object.fromEntries(new FormData(event.currentTarget)));
        toast('Coordinator created.');
        await renderCoordinators(root, schoolId);
      } catch (error) { toast(error.message, 'error'); }
      finally { submit.disabled = false; }
    });
    root.querySelectorAll('.js-coordinator-status').forEach((button) => {
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          await api().put(route, { id: Number(button.dataset.id), is_active: button.dataset.activate === 'true' });
          await renderCoordinators(root, schoolId);
        } catch (error) { toast(error.message, 'error'); }
        finally { button.disabled = false; }
      });
    });
  }

  async function renderTopUps(root, params) {
    const { esc, fmtDate, toast, badge } = app();
    const data = await api().get('/api/top-ups?' + params);
    const schoolId = params.get('school_id') || '0';
    const status = params.get('status') || 'all';
    const manageable = data.schools.filter((school) => data.manageable.includes(school.id));
    root.innerHTML = `
      ${manageable.length ? `<div class="card">
        <div class="card-header"><h2 class="card-title">New top-up order</h2></div>
        <form class="card-body form-grid-3 js-create-top-up">
          <div class="form-group"><label>School<select name="school_id">${options(manageable, schoolId, 'school_name')}</select></label></div>
          <div class="form-group"><label>Find student<input type="search" name="student_search" maxlength="100" placeholder="Name or admission number"></label><button type="button" class="btn btn-outline btn-sm js-find-student">Search</button></div>
          <div class="form-group"><label>Student<select name="student_id" required></select></label></div>
          <div class="form-group"><label>Reason<select name="reason"><option>Existing Student</option><option>New Admission</option></select></label></div>
          <div class="form-span-2 js-top-up-items"></div>
          <div class="actions-row form-span-2"><button class="btn btn-outline btn-sm js-add-top-up-line" type="button">Add product</button><button class="btn btn-primary js-create-submit">Create top-up</button></div>
        </form>
      </div>` : ''}
      <div class="card"><div class="card-header"><h2 class="card-title">Top-up orders</h2></div>
        <form class="card-body form-grid-3 workflow-filters">
          <div class="form-group"><label>School<select name="school_id"><option value="0">All accessible schools</option>${options(data.schools, schoolId, 'school_name')}</select></label></div>
          <div class="form-group"><label>Status<select name="status">${['all','pending','overdue','delivered'].map((item) => `<option value="${item}" ${item === status ? 'selected' : ''}>${item[0].toUpperCase() + item.slice(1)}</option>`).join('')}</select></label></div>
          <div><button class="btn btn-primary">Apply filters</button></div>
        </form>
        ${data.orders.length ? data.orders.map((order) => `<div class="card-body">
          <h3>${esc(order.order_number)} · ${esc(order.student_name)} ${order.overdue ? '<span class="badge badge-magenta">Overdue</span>' : badge(order.pending ? 'Pending' : 'Delivered')}</h3>
          <div class="small text-muted">${esc(order.school_name)} · ${esc(order.reason)} · Ordered ${fmtDate(order.order_date)} · Due ${fmtDate(order.due_date)}</div>
          <p>${order.pending} pending · ${order.delivered} delivered</p>
          <div class="table-wrap"><table class="data-table">
            <thead><tr><th>Product</th><th>Ordered</th><th>Pending</th><th>Delivered</th><th>Handover</th></tr></thead>
            <tbody>${order.items.map((item) => `<tr><td>${esc(item.product_name)}</td><td>${item.quantity}</td><td>${item.quantity - item.delivered_quantity}</td><td>${item.delivered_quantity}</td>
              <td>${order.can_manage && item.delivered_quantity < item.quantity ? `<form class="actions-row js-top-up-delivery" data-id="${item.id}">
                <input type="number" name="delivered_quantity" aria-label="Total delivered quantity" min="${item.delivered_quantity}" max="${item.quantity}" value="${item.delivered_quantity}" class="input-inline" required>
                <button class="btn btn-primary btn-sm">Save total</button>
              </form>` : fmtDate(item.actual_delivery_date)}</td></tr>`).join('')}</tbody>
          </table></div>
        </div>`).join('') : '<div class="empty-state">No top-up orders match these filters.</div>'}
        ${pagination('top-ups', params, data.more)}
      </div>`;
    bindFilter(root, 'top-ups');
    for (const form of root.querySelectorAll('.js-top-up-delivery')) {
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const submit = form.querySelector('button');
        submit.disabled = true;
        try {
          await api().put('/api/top-ups/items/' + Number(form.dataset.id), { delivered_quantity: Number(form.elements.delivered_quantity.value) });
          toast('Delivered quantity updated.');
          await renderTopUps(root, params);
        } catch (err) { toast(err.message, 'error'); }
        finally { submit.disabled = false; }
      });
    }
    const create = root.querySelector('.js-create-top-up');
    if (!create) return;
    const items = root.querySelector('.js-top-up-items');
    const submit = root.querySelector('.js-create-submit');
    const school = create.elements.school_id;
    const student = create.elements.student_id;
    let catalog = [];
    let requestSignature;
    let requestKey;
    let catalogRequest = 0;

    function addLine() {
      if (items.children.length >= 20) return;
      const row = document.createElement('div');
      row.className = 'actions-row';
      row.innerHTML = `<select name="product_id" aria-label="Uniform product" required><option value="">Select uniform</option>${options(catalog, '', 'product_name')}</select>
        <input type="number" name="quantity" aria-label="Quantity" value="1" min="1" max="50" class="input-inline" required>
        <button class="btn btn-outline btn-sm" type="button">Remove</button>`;
      row.querySelector('button').addEventListener('click', () => row.remove());
      items.append(row);
    }

    async function loadCatalog(resetProducts) {
      submit.disabled = true;
      const request = ++catalogRequest;
      student.innerHTML = '<option value="">Searching…</option>';
      if (resetProducts) items.innerHTML = '';
      try {
        const result = await api().get('/api/schools/' + Number(school.value) + '/top-up-catalog?' +
          new URLSearchParams({ q: create.elements.student_search.value }));
        if (request !== catalogRequest) return;
        catalog = result.products;
        const names = result.students.map((student) => ({ id: student.id, label: student.student_name + ' (' + student.admission_no + ') · ' + student.class_name }));
        student.innerHTML = '<option value="">' + (names.length ? 'Select student' : 'No matching active students') + '</option>' + options(names, '', 'label');
        if (resetProducts) addLine();
        submit.disabled = !names.length || !catalog.length;
      } catch (err) {
        if (request === catalogRequest) toast(err.message, 'error');
      }
    }

    school.addEventListener('change', () => { create.elements.student_search.value = ''; loadCatalog(true); });
    root.querySelector('.js-find-student').addEventListener('click', () => loadCatalog(false));
    create.elements.student_search.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); loadCatalog(false); }
    });
    root.querySelector('.js-add-top-up-line').addEventListener('click', addLine);
    create.addEventListener('submit', async (event) => {
      event.preventDefault();
      const payload = {
        school_id: Number(school.value), student_id: Number(student.value), reason: create.elements.reason.value,
        items: [...items.children].map((row) => ({
          product_id: Number(row.querySelector('[name=product_id]').value), quantity: Number(row.querySelector('[name=quantity]').value)
        }))
      };
      const signature = JSON.stringify(payload);
      if (signature !== requestSignature) {
        requestSignature = signature;
        requestKey = crypto.randomUUID();
      }
      submit.disabled = true;
      try {
        const result = await api().post('/api/top-ups', { ...payload, request_key: requestKey });
        toast('Top-up ' + result.order_number + ' created. Due ' + fmtDate(result.due_date) + '.');
        await renderTopUps(root, new URLSearchParams({ school_id: payload.school_id }));
      } catch (err) { toast(err.message, 'error'); }
      finally { submit.disabled = false; }
    });
    await loadCatalog(true);
  }

  return { renderRoster, renderTopUps };
})();
