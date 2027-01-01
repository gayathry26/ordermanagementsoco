'use strict';

window.SoCoViews = (() => {
  const api = () => window.SoCoAPI;
  const app = () => window.SoCoApp;

  const MEAS_STATUSES = ['Pending', 'Completed'];
  const DELIV_STATUSES = ['Pending', 'Processing', 'Ready for Dispatch', 'Dispatched', 'Delivered'];
  const ISSUE_CATS = ['Loose Fitting', 'Tight Fitting', 'Stitching Issue', 'Fabric Issue', 'Other', 'Fitting Issue'];
  const ISSUE_STATUSES = ['Open', 'Under Review', 'In Progress', 'Resolved', 'Closed'];

  function studentEnrollment(student) {
    const { esc, fmtDate } = app();
    if (!student.exit_date) return '<span class="badge badge-green">Active</span>';
    return `<span class="badge badge-neutral">${esc(student.exit_reason)}</span>
      <div class="small text-muted">Left ${fmtDate(student.exit_date)}${student.tc_number ? ' · TC ' + esc(student.tc_number) : ''}</div>`;
  }

  function bindWithdrawal(root, schoolId, refresh) {
    const buttons = root.querySelectorAll('[data-withdraw-student]');
    if (!buttons.length) return;
    const { toast, todayIso } = app();
    root.insertAdjacentHTML('beforeend', `<dialog class="card withdrawal-dialog" aria-labelledby="withdrawalTitle">
      <form class="card-body">
        <h2 id="withdrawalTitle" class="card-title">Record student withdrawal</h2>
        <p class="small text-muted js-withdrawal-student"></p>
        <div class="form-grid">
          <div class="form-group"><label for="withdrawalDate">Leaving date</label>
            <input id="withdrawalDate" type="date" name="exit_date" max="${todayIso()}" required>
          </div>
          <div class="form-group"><label for="withdrawalReason">Reason</label>
            <select id="withdrawalReason" name="reason"><option>Left School</option><option>TC Issued</option></select>
          </div>
          <div class="form-group js-tc-number" hidden><label for="withdrawalTcNumber">TC number (optional)</label>
            <input id="withdrawalTcNumber" name="tc_number" maxlength="60" disabled>
          </div>
        </div>
        <div class="actions-row">
          <button type="submit" class="btn btn-primary">Save withdrawal</button>
          <button type="button" class="btn btn-outline js-cancel-withdrawal">Cancel</button>
        </div>
      </form>
    </dialog>`);
    const dialog = root.querySelector('.withdrawal-dialog');
    const form = dialog.querySelector('form');
    const certificateGroup = dialog.querySelector('.js-tc-number');
    const fields = form.elements;
    let studentId;
    const showCertificate = () => {
      const isTc = fields.reason.value === 'TC Issued';
      certificateGroup.hidden = !isTc;
      fields.tc_number.disabled = !isTc;
      certificateGroup.style.display = isTc ? '' : 'none';
    };
    for (const button of buttons) {
      button.addEventListener('click', () => {
        studentId = Number(button.dataset.withdrawStudent);
        form.reset();
        fields.exit_date.value = todayIso();
        dialog.querySelector('.js-withdrawal-student').textContent = button.dataset.studentName;
        showCertificate();
        dialog.showModal();
      });
    }
    fields.reason.addEventListener('change', showCertificate);
    dialog.querySelector('.js-cancel-withdrawal').addEventListener('click', () => dialog.close());
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      try {
        await api().post(`/api/schools/${schoolId}/students/${studentId}/withdrawal`, Object.fromEntries(new FormData(form)));
        dialog.close();
        toast('Withdrawal recorded.');
        await refresh();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        submit.disabled = false;
      }
    });
  }

  function alterationResolution(issue) {
    const { fmtDate } = app();
    if (issue.resolved_at) {
      const late = issue.resolved_at.slice(0, 10) > issue.resolution_due_date;
      return `<span class="small text-muted">Completed ${fmtDate(issue.resolved_at)} · ${Number(issue.resolution_days)} calendar day(s) · Due ${fmtDate(issue.resolution_due_date)}</span>
        ${late ? '<span class="badge badge-yellow">Completed late</span>' : ''}`;
    }
    return `<span class="small text-muted">Resolve by ${fmtDate(issue.resolution_due_date)}</span>
      ${Number(issue.resolution_overdue) ? '<span class="badge badge-magenta">Overdue</span>' : ''}`;
  }

  function alterationGoodBadge(issue) {
    return Number(issue.reported_good) === 1 ? '<span class="badge badge-green">Good · reported within 4 days</span>' : '';
  }

  // =========================================================================
  // 1. DASHBOARD (Live MySQL Stats for Admin / KAM / Principal)
  // =========================================================================
  async function renderDashboard(root, user) {
    const { esc, badge, fmtDate } = app();
    const data = await api().get('/api/dashboard');
    const s = data.stats;

    const totalMeas = Math.max(1, s.measurements_completed + s.measurements_pending);
    const totalDeliv = Math.max(1, s.products_delivered + s.products_pending);
    const measPct = Math.round((s.measurements_completed / totalMeas) * 100);
    const delivPct = Math.round((s.products_delivered / totalDeliv) * 100);

    const cards = [];
    if (user.role === 'admin' || user.role === 'kam') {
      cards.push({ label: user.role === 'admin' ? 'Total Schools' : 'Assigned Schools', val: s.total_schools, cls: 'accent-green' });
    }
    cards.push({ label: 'Active Students', val: s.total_students, cls: '' });
    if (user.role === 'admin') {
      cards.push({ label: 'Total Orders', val: s.total_orders, cls: '' });
    }
    cards.push({ label: 'Measurements Completed', val: s.measurements_completed, sub: `${measPct}% completed`, cls: 'accent-green' });
    cards.push({ label: 'Measurements Pending', val: s.measurements_pending, cls: 'accent-yellow' });
    cards.push({ label: 'Products Delivered', val: s.products_delivered, sub: `${delivPct}% delivered`, cls: 'accent-green' });
    cards.push({ label: 'Products Pending', val: s.products_pending, cls: 'accent-yellow' });
    if (user.role === 'admin' || user.role === 'principal') {
      cards.push({ label: user.role === 'admin' ? 'Total Issues' : 'Total Issues Raised', val: s.total_issues, cls: '' });
    }
    cards.push({ label: 'Open Issues', val: s.open_issues, cls: 'accent-magenta' });

    const delivBars = Object.entries(s.delivery_breakdown)
      .map(([status, cnt]) => {
        const pct = Math.round((cnt / totalDeliv) * 100);
        const fill = status === 'Delivered' ? '' : status === 'Pending' ? 'bar-fill-black' : 'bar-fill-yellow';
        return `<div>
          <div class="bar-row-head"><span>${esc(status)}</span><span class="fw-600">${cnt} (${pct}%)</span></div>
          <div class="bar-track"><div class="bar-fill ${fill}" style="width:${pct}%"></div></div>
        </div>`;
      })
      .join('');

    const issueTotal = Math.max(1, s.total_issues);
    const issueBars = Object.entries(s.issue_breakdown)
      .map(([cat, cnt]) => {
        const pct = Math.round((cnt / issueTotal) * 100);
        return `<div>
          <div class="bar-row-head"><span>${esc(cat)}</span><span class="fw-600">${cnt}</span></div>
          <div class="bar-track"><div class="bar-fill bar-fill-magenta" style="width:${pct}%"></div></div>
        </div>`;
      })
      .join('');

    const issuesRows = data.recentIssues.length
      ? `<table class="data-table">
          <thead><tr><th>Code</th><th>Student / School</th><th>Product</th><th>Category</th><th>Status</th></tr></thead>
          <tbody>${data.recentIssues
            .map(
              (i) => `<tr>
              <td class="fw-600">${esc(i.issue_code)}</td>
              <td><div>${esc(i.student_name)}</div><div class="small text-muted">${esc(i.school_name)}</div></td>
              <td>${esc(i.product_name)}</td>
              <td>${esc(i.category)}</td>
              <td>${badge(i.status)} ${alterationGoodBadge(i)}</td>
            </tr>`
            )
            .join('')}</tbody>
        </table>`
      : '<div class="empty-state">No post-delivery issues reported yet.</div>';

    const logsHtml = data.recentLogs.length
      ? `<ul class="timeline">${data.recentLogs
          .map(
            (l) => `<li>
            <div class="fw-600">${esc(l.action)} <span class="small text-muted">by ${esc(l.full_name || 'System')}</span></div>
            <div class="small">${esc(l.details)}</div>
            <div class="small text-muted">${esc(l.created_at)}</div>
          </li>`
          )
          .join('')}</ul>`
      : '<div class="empty-state">No recent activity logged.</div>';

    const followUps = data.alterationFollowUps || [];
    const followUpPanel = followUps.length ? `<div class="card">
      <div class="card-header"><h2 class="card-title">Alteration follow-ups (${followUps.length})</h2></div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Student / School</th><th>Product</th><th>Delivered</th><th>Follow up by</th></tr></thead>
        <tbody>${followUps.map((item) => `<tr>
          <td>${esc(item.student_name)}<div class="small text-muted">${esc(item.school_name)}</div></td>
          <td>${esc(item.product_name)}</td>
          <td>${fmtDate(item.actual_delivery_date)}</td>
          <td><span class="badge badge-yellow">${fmtDate(item.follow_up_by)}</span></td>
        </tr>`).join('')}</tbody>
      </table></div>
    </div>` : '';

    root.innerHTML = `
      ${followUpPanel}
      <div class="stats-grid">
        ${cards
          .map(
            (c) => `<div class="stat-card ${c.cls}">
            <div class="stat-label">${esc(c.label)}</div>
            <div class="stat-value">${c.val}</div>
            ${c.sub ? `<div class="stat-sub">${esc(c.sub)}</div>` : ''}
          </div>`
          )
          .join('')}
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Product Delivery Pipeline</h2>
            <a href="#deliveries" class="btn btn-outline btn-sm">View Deliveries</a>
          </div>
          <div class="card-body"><div class="bar-list">${delivBars}</div></div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Issues by Category</h2>
            <a href="#issues" class="btn btn-outline btn-sm">View Issues</a>
          </div>
          <div class="card-body"><div class="bar-list">${issueBars}</div></div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Recent Post-Delivery Issues</h2>
            <a href="#issues" class="btn btn-primary btn-sm">Open Issues</a>
          </div>
          <div class="table-wrap">${issuesRows}</div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Recent Activity Log</h2>
            <a href="#reports" class="btn btn-outline btn-sm">Reports</a>
          </div>
          <div class="card-body">${logsHtml}</div>
        </div>
      </div>`;
  }

  // =========================================================================
  // 2. SCHOOLS (Admin Existing Schools / KAM Assigned Schools)
  // =========================================================================
  async function renderSchools(root, user) {
    const { esc, badge } = app();
    const { schools } = await api().get('/api/schools');

    const rowsHtml = schools.length
      ? `<table class="data-table" id="schoolsTable">
          <thead>
            <tr>
              <th>School Name</th>
              <th>Contact Person</th>
              <th>Contact Number</th>
              <th>Assigned KAM</th>
              <th>Total Students</th>
              <th>Order Status</th>
              <th>Delivery Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${schools
              .map((s) => {
                const totalItems = Number(s.total_items || 0);
                const delivItems = Number(s.delivered_items || 0);
                const delivStatus =
                  totalItems === 0 ? 'Pending' : delivItems === totalItems ? 'Delivered' : delivItems > 0 ? 'Processing' : 'Pending';
                return `<tr>
                  <td>
                    <a href="#school/${s.id}" class="fw-600">${esc(s.school_name)}</a>
                    <div class="small text-muted">${esc(s.school_code)}</div>
                  </td>
                  <td>${esc(s.contact_person)}</td>
                  <td>${esc(s.contact_number)}</td>
                  <td>${esc(s.assigned_kams || 'Unassigned')}</td>
                  <td class="fw-600">${Number(s.total_students)}</td>
                  <td>${badge(Number(s.total_orders) > 0 ? `${s.total_orders} Active` : 'No Orders')}</td>
                  <td>${badge(delivStatus)} ${totalItems > 0 ? `<span class="small text-muted">(${delivItems}/${totalItems})</span>` : ''}</td>
                  <td><a href="#school/${s.id}" class="btn btn-outline btn-sm">${user.role === 'admin' ? 'View / Edit' : 'View Students'}</a></td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>`
      : '<div class="empty-state">No schools found.</div>';

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">${user.role === 'admin' ? 'Registered Schools' : 'Assigned Schools'} (${schools.length})</h2>
          <div class="actions-row">
            <input type="text" id="schoolSearch" class="input-inline" placeholder="Search school, contact...">
            ${user.role === 'admin' ? '<a href="#school-add" class="btn btn-primary btn-sm">+ Add New School</a>' : ''}
          </div>
        </div>
        <div class="table-wrap">${rowsHtml}</div>
      </div>`;

    document.getElementById('schoolSearch')?.addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      document.querySelectorAll('#schoolsTable tbody tr').forEach((tr) => {
        tr.style.display = tr.textContent.toLowerCase().includes(q) ? '' : 'none';
      });
    });
  }

  // =========================================================================
  // 3. ADD NEW SCHOOL (Admin)
  // =========================================================================
  async function renderSchoolAdd(root) {
    const { esc, genPassword, toast } = app();
    const [{ kams }, { products }] = await Promise.all([api().get('/api/kams'), api().get('/api/products?active=1')]);

    root.innerHTML = `
      <div id="newCredBox"></div>
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Register New Partner School</h2>
          <a href="#schools" class="btn btn-outline btn-sm">Back to Schools</a>
        </div>
        <div class="card-body">
          <form id="addSchoolForm">
            <div class="form-grid">
              <div class="form-group">
                <label>School Name *</label>
                <input type="text" name="school_name" required>
              </div>
              <div class="form-group">
                <label>Contact Person / Principal Name *</label>
                <input type="text" name="contact_person" required>
              </div>
              <div class="form-group">
                <label>Contact Number *</label>
                <input type="text" name="contact_number" required>
              </div>
              <div class="form-group">
                <label>Email Address *</label>
                <input type="email" name="email" required>
              </div>
              <div class="form-group form-span-2">
                <label>School Address *</label>
                <textarea name="address" rows="2" required></textarea>
              </div>
              <div class="form-group">
                <label>Assigned KAM</label>
                <select name="kam_user_id">
                  <option value="0">-- Assign Later --</option>
                  ${kams.map((k) => `<option value="${k.id}">${esc(k.full_name)} (${esc(k.username)})</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label>Products Purchased</label>
                <div class="checkbox-grid">
                  ${products
                    .map(
                      (p) => `<label class="checkbox-item">
                      <input type="checkbox" name="products" value="${p.id}">
                      <span>${esc(p.product_name)}</span>
                    </label>`
                    )
                    .join('')}
                </div>
              </div>
              <div class="form-group">
                <label>Principal Login Username *</label>
                <input type="text" name="username" required placeholder="e.g. principal_stxavier">
              </div>
              <div class="form-group">
                <label>Principal Login Password *</label>
                <div class="actions-row">
                  <input type="text" id="newSchoolPass" name="password" value="${esc(genPassword())}" required style="flex:1">
                  <button type="button" id="genPassBtn" class="btn btn-outline btn-sm">Generate</button>
                </div>
                <div class="form-hint">Hashed securely on the backend using Node.js crypto.scrypt.</div>
              </div>
            </div>
            <div class="actions-row" style="margin-top:18px;">
              <button type="submit" class="btn btn-primary">Create School &amp; Principal Login</button>
              <a href="#schools" class="btn btn-outline">Cancel</a>
            </div>
          </form>
        </div>
      </div>`;

    document.getElementById('genPassBtn').addEventListener('click', () => {
      document.getElementById('newSchoolPass').value = genPassword();
    });

    document.getElementById('addSchoolForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = {
        school_name: fd.get('school_name'),
        contact_person: fd.get('contact_person'),
        contact_number: fd.get('contact_number'),
        email: fd.get('email'),
        address: fd.get('address'),
        kam_user_id: Number(fd.get('kam_user_id') || 0),
        username: fd.get('username'),
        password: fd.get('password'),
        products: fd.getAll('products').map(Number),
      };
      try {
        const res = await api().post('/api/schools', payload);
        toast(`School created! Principal Username: ${res.credentials.username} | Password: ${res.credentials.password}`, 'success');
        window.location.hash = `#school/${res.school_id}`;
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  // =========================================================================
  // 4. SCHOOL DETAIL (Admin Edit/Reset/Students | KAM Class-wise Students)
  // =========================================================================
  async function renderSchoolDetail(root, user, schoolId) {
    const { esc, genPassword, toast } = app();
    const detail = await api().get(`/api/schools/${schoolId}`);
    const s = detail.school;

    let adminPanels = '';
    if (user.role === 'admin') {
      const [{ kams }, { products }] = await Promise.all([api().get('/api/kams'), api().get('/api/products?active=1')]);
      adminPanels = `
        <div class="grid-2">
          <div class="card">
            <div class="card-header">
              <h2 class="card-title">School Profile &amp; Assignment</h2>
              <span class="badge badge-neutral">${esc(s.school_code)}</span>
            </div>
            <div class="card-body">
              <form id="editSchoolForm">
                <div class="form-grid">
                  <div class="form-group"><label>School Name *</label><input type="text" name="school_name" value="${esc(s.school_name)}" required></div>
                  <div class="form-group"><label>Contact Person *</label><input type="text" name="contact_person" value="${esc(s.contact_person)}" required></div>
                  <div class="form-group"><label>Contact Number *</label><input type="text" name="contact_number" value="${esc(s.contact_number)}" required></div>
                  <div class="form-group"><label>Email *</label><input type="email" name="email" value="${esc(s.email)}" required></div>
                  <div class="form-group form-span-2"><label>Address *</label><textarea name="address" rows="2" required>${esc(s.address)}</textarea></div>
                  <div class="form-group form-span-2">
                    <label>Assigned KAM</label>
                    <select name="kam_user_id">
                      <option value="0">-- Unassigned --</option>
                      ${kams
                        .map(
                          (k) =>
                            `<option value="${k.id}" ${Number(detail.assigned_kam_id) === Number(k.id) ? 'selected' : ''}>${esc(k.full_name)} (${esc(k.username)})</option>`
                        )
                        .join('')}
                    </select>
                  </div>
                  <div class="form-group form-span-2">
                    <label>Products Purchased</label>
                    <div class="checkbox-grid">
                      ${products
                        .map(
                          (p) => `<label class="checkbox-item">
                          <input type="checkbox" name="products" value="${p.id}" ${detail.product_ids.includes(Number(p.id)) ? 'checked' : ''}>
                          <span>${esc(p.product_name)}</span>
                        </label>`
                        )
                        .join('')}
                    </div>
                  </div>
                </div>
                <div style="margin-top:14px;"><button type="submit" class="btn btn-primary">Save Changes</button></div>
              </form>
            </div>
          </div>

          <div>
            <div class="card">
              <div class="card-header"><h2 class="card-title">Principal Login Credentials</h2></div>
              <div class="card-body">
                ${
                  detail.principal
                    ? `<div class="info-grid" style="margin-bottom:14px;">
                        <div><div class="info-item-label">Username</div><div class="info-item-value">${esc(detail.principal.username)}</div></div>
                        <div><div class="info-item-label">Last Login</div><div class="info-item-value">${esc(detail.principal.last_login_at || 'Never')}</div></div>
                      </div>
                      <form id="resetPassForm">
                        <div class="form-group">
                          <label>Reset Principal Password</label>
                          <div class="actions-row">
                            <input type="text" id="resetPassInput" name="new_password" value="${esc(genPassword())}" required style="flex:1">
                            <button type="button" id="genResetBtn" class="btn btn-outline btn-sm">Generate</button>
                            <button type="submit" class="btn btn-dark btn-sm">Reset</button>
                          </div>
                        </div>
                      </form>`
                    : '<p class="text-muted">No Principal login found.</p>'
                }
              </div>
            </div>

            <div class="card">
              <div class="card-header"><h2 class="card-title">Add Class &amp; Sections</h2></div>
              <div class="card-body">
                <form id="addClassForm" class="form-grid">
                  <div class="form-group"><label>Class / Grade *</label><input type="text" name="class_name" required placeholder="e.g. Grade 6"></div>
                  <div class="form-group"><label>Sections (comma-separated)</label><input type="text" name="sections" value="A, B" required></div>
                  <div class="form-span-2"><button type="submit" class="btn btn-outline btn-sm">+ Add Class</button></div>
                </form>
              </div>
            </div>
          </div>
        </div>`;
    }

    const addStudentBar =
      user.role === 'admin'
        ? `<div class="card-body" style="border-bottom:1px solid var(--color-border);background:#FAFAFA;">
            <form id="addStudentForm" class="form-grid-3">
              <div class="form-group"><label>Student Name *</label><input type="text" name="student_name" required placeholder="Full name"></div>
              <div class="form-group"><label>Admission No *</label><input type="text" name="admission_no" required placeholder="e.g. ADM-2026-01"></div>
              <div class="form-group"><label>Actual Admission Date</label><input type="date" name="admission_date" required></div>
              <div class="form-group">
                <label>Class &amp; Section *</label>
                <select name="section_id" required>
                  <option value="">-- Select --</option>
                  ${detail.sections.map((sec) => `<option value="${sec.id}">${esc(sec.class_name)} - ${esc(sec.section_name)}</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label>Academic Year *</label>
                <select name="academic_year_id" required>
                  ${detail.academicYears.map((ay) => `<option value="${ay.id}" ${ay.is_current ? 'selected' : ''}>${esc(ay.year_label)}</option>`).join('')}
                </select>
              </div>
              <div class="form-group"><label>Parent Phone</label><input type="text" name="parent_phone" placeholder="Optional"></div>
              <div class="form-group" style="display:flex;align-items:flex-end;"><button type="submit" class="btn btn-primary">+ Add Student</button></div>
            </form>
          </div>`
        : '';

    root.innerHTML = `
      ${adminPanels}
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">${esc(s.school_name)} — Class-wise Students (${detail.students.filter((student) => !student.exit_date).length} active)</h2>
          <a href="#roster?school_id=${s.id}" class="btn btn-outline btn-sm">Admissions &amp; Coordinators</a>
          <a href="#orders?school_id=${s.id}" class="btn btn-primary btn-sm">View School Orders</a>
        </div>
        ${addStudentBar}
        <div class="table-wrap">
          ${
            detail.students.length
              ? `<table class="data-table">
                  <thead><tr><th>Admission No</th><th>Student Name</th><th>Class</th><th>Section</th><th>Academic Year</th><th>Parent Phone</th><th>Enrollment</th></tr></thead>
                  <tbody>${detail.students
                    .map(
                      (st) => `<tr>
                      <td class="fw-600">${esc(st.admission_no)}</td>
                      <td class="fw-600">${esc(st.student_name)}</td>
                      <td>${esc(st.class_name)}</td>
                      <td>${esc(st.section_name)}</td>
                      <td>${esc(st.year_label)}</td>
                      <td>${esc(st.parent_phone || '—')}</td>
                      <td>${studentEnrollment(st)} ${st.exit_date ? '' : `<button type="button" class="btn btn-outline btn-sm" data-withdraw-student="${st.id}" data-student-name="${esc(st.student_name)}">Record withdrawal</button>`}</td>
                    </tr>`
                    )
                    .join('')}</tbody>
                </table>`
              : '<div class="empty-state">No students registered in this school yet.</div>'
          }
        </div>
      </div>`;

    if (user.role === 'admin') {
      bindWithdrawal(root, schoolId, () => renderSchoolDetail(root, user, schoolId));
      document.getElementById('editSchoolForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api().put(`/api/schools/${schoolId}`, {
            school_name: fd.get('school_name'),
            contact_person: fd.get('contact_person'),
            contact_number: fd.get('contact_number'),
            email: fd.get('email'),
            address: fd.get('address'),
            kam_user_id: Number(fd.get('kam_user_id') || 0),
            products: fd.getAll('products').map(Number),
          });
          toast('School profile updated.');
          renderSchoolDetail(root, user, schoolId);
        } catch (err) {
          toast(err.message, 'error');
        }
      });

      document.getElementById('genResetBtn')?.addEventListener('click', () => {
        document.getElementById('resetPassInput').value = genPassword();
      });

      document.getElementById('resetPassForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const new_password = document.getElementById('resetPassInput').value;
        try {
          const res = await api().post(`/api/schools/${schoolId}/reset-password`, { new_password });
          toast(`Password reset for ${res.username} -> New Password: ${res.password}`, 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      });

      document.getElementById('addClassForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api().post(`/api/schools/${schoolId}/classes`, {
            class_name: fd.get('class_name'),
            sections: fd.get('sections'),
          });
          toast('Class & sections added.');
          renderSchoolDetail(root, user, schoolId);
        } catch (err) {
          toast(err.message, 'error');
        }
      });

      document.getElementById('addStudentForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api().post(`/api/schools/${schoolId}/students`, {
            student_name: fd.get('student_name'),
            admission_no: fd.get('admission_no'),
            admission_date: fd.get('admission_date'),
            section_id: Number(fd.get('section_id')),
            academic_year_id: Number(fd.get('academic_year_id')),
            parent_phone: fd.get('parent_phone'),
          });
          toast('Student added successfully.');
          renderSchoolDetail(root, user, schoolId);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }
  }

  // =========================================================================
  // 5. KAM MANAGEMENT & SCHOOL-WISE PERMISSIONS (SoCo Admin)
  // =========================================================================
  const PERM_LABELS = [
    ['can_view_school', 'View assigned school'],
    ['can_manage_classes', 'Add/Edit classes'],
    ['can_manage_sections', 'Add/Edit sections'],
    ['can_view_students', 'View student records'],
    ['can_upload_excel', 'Upload Excel'],
    ['can_edit_students', 'Add/Edit student details'],
    ['can_add_products', 'Add products'],
    ['can_edit_products', 'Edit product details'],
    ['can_delete_products', 'Remove or cancel products'],
    ['can_update_measurement_status', 'Update measurement status'],
    ['can_update_measurement_date', 'Update measurement date'],
    ['can_update_product_status', 'Update delivery status'],
    ['can_update_delivery_date', 'Update delivery date'],
    ['can_view_issues', 'View issues'],
    ['can_update_issue_status', 'Update issue status'],
  ];

  async function renderKams(root) {
    const { esc, badge, genPassword, toast } = app();
    const { kams, schools } = await api().get('/api/kams');

    root.innerHTML = `
      <div class="card">
        <div class="card-header"><h2 class="card-title">Create Key Account Manager (KAM)</h2></div>
        <div class="card-body">
          <form id="createKamForm" class="form-grid-3">
            <div class="form-group"><label>KAM Name *</label><input type="text" name="full_name" required placeholder="Full name"></div>
            <div class="form-group"><label>Contact Number</label><input type="text" name="phone" placeholder="+91 98765 43210"></div>
            <div class="form-group"><label>Email Address</label><input type="email" name="email" placeholder="kam@soco.in"></div>
            <div class="form-group"><label>Login Username *</label><input type="text" name="username" required placeholder="kam_name"></div>
            <div class="form-group">
              <label>Login Password *</label>
              <div class="actions-row">
                <input type="text" id="kamPass" name="password" value="${esc(genPassword())}" required style="flex:1">
                <button type="button" id="genKamPass" class="btn btn-outline btn-sm">Generate</button>
              </div>
            </div>
            <div class="form-group" style="display:flex;align-items:flex-end;"><button type="submit" class="btn btn-primary">+ Create KAM</button></div>
          </form>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">KAM Accounts, School Assignments &amp; Explicit Permissions (${kams.length})</h2>
          <span class="small text-muted">Admin must explicitly grant permissions per school</span>
        </div>
        <div class="card-body">
          ${
            kams.length
              ? kams
                  .map(
                    (k) => `<div style="border:1px solid var(--color-border);border-radius:6px;padding:16px;margin-bottom:18px;">
                    <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid var(--color-border);">
                      <div>
                        <span class="fw-600" style="font-size:15px;">${esc(k.full_name)}</span>
                        <span class="small text-muted">(@${esc(k.username)})</span>
                        &nbsp;${badge(k.is_active ? 'Active' : 'Inactive')}
                        <div class="small text-muted">${esc(k.email || '—')} | ${esc(k.phone || '—')}</div>
                      </div>
                      <div class="actions-row">
                        <button type="button" class="btn ${k.is_active ? 'btn-outline' : 'btn-primary'} btn-sm toggleKamBtn" data-kam-id="${k.id}">
                          ${k.is_active ? 'Deactivate Account' : 'Activate Account'}
                        </button>
                        <form class="actions-row resetKamPassForm" data-kam-id="${k.id}">
                          <input type="text" name="new_password" class="input-inline" value="${esc(genPassword())}" style="width:120px" required>
                          <button type="submit" class="btn btn-dark btn-sm">Reset Password</button>
                        </form>
                      </div>
                    </div>

                    <form class="kamAssignForm" data-kam-id="${k.id}">
                      ${schools
                        .map((sc) => {
                          const assigned = k.assigned_school_ids.includes(Number(sc.id));
                          const sp = (k.permissions && k.permissions[sc.id]) || {};
                          return `<div class="kamSchoolPermBlock" data-school-id="${sc.id}" style="border:1px solid var(--color-border);border-radius:6px;padding:10px 12px;margin-bottom:10px;background:${assigned ? '#FAFAFA' : '#FFFFFF'};">
                            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
                              <label class="checkbox-item fw-600">
                                <input type="checkbox" class="kamSchoolCheck" value="${sc.id}" ${assigned ? 'checked' : ''}>
                                <span>${esc(sc.school_name)} <span class="small text-muted">(${esc(sc.school_code)})</span></span>
                              </label>
                              <div class="actions-row kamPermTools" style="display:${assigned ? 'flex' : 'none'};">
                                <button type="button" class="btn btn-outline btn-sm js-grant-all">Grant All</button>
                                <button type="button" class="btn btn-outline btn-sm js-clear-all">Clear All</button>
                              </div>
                            </div>
                            <div class="checkbox-grid kamPermGrid" style="margin-top:8px;display:${assigned ? 'grid' : 'none'};">
                              ${PERM_LABELS.map(
                                ([pkey, plabel]) => `<label class="checkbox-item">
                                  <input type="checkbox" class="kamPermBox" data-perm="${pkey}" ${sp[pkey] ? 'checked' : ''}>
                                  <span>${esc(plabel)}</span>
                                </label>`
                              ).join('')}
                            </div>
                          </div>`;
                        })
                        .join('')}
                      <button type="submit" class="btn btn-primary btn-sm">Save Assignments &amp; Permissions</button>
                    </form>
                  </div>`
                  )
                  .join('')
              : '<div class="empty-state">No KAMs created yet.</div>'
          }
        </div>
      </div>`;

    document.getElementById('genKamPass').addEventListener('click', () => {
      document.getElementById('kamPass').value = genPassword();
    });

    document.getElementById('createKamForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await api().post('/api/kams', Object.fromEntries(fd.entries()));
        toast(`KAM created! Username: ${res.credentials.username} | Password: ${res.credentials.password}`);
        renderKams(root);
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    document.querySelectorAll('.toggleKamBtn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await api().put(`/api/kams/${btn.dataset.kamId}/toggle`, {});
          toast(res.is_active ? 'KAM account activated.' : 'KAM account deactivated.');
          renderKams(root);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    document.querySelectorAll('.resetKamPassForm').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const new_password = new FormData(form).get('new_password');
        try {
          const res = await api().post(`/api/kams/${form.dataset.kamId}/reset-password`, { new_password });
          toast(`Password reset for ${res.username} -> New Password: ${res.password}`);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    document.querySelectorAll('.kamSchoolCheck').forEach((chk) => {
      chk.addEventListener('change', () => {
        const block = chk.closest('.kamSchoolPermBlock');
        block.querySelector('.kamPermGrid').style.display = chk.checked ? 'grid' : 'none';
        block.querySelector('.kamPermTools').style.display = chk.checked ? 'flex' : 'none';
        block.style.background = chk.checked ? '#FAFAFA' : '#FFFFFF';
      });
    });

    document.querySelectorAll('.js-grant-all').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.closest('.kamSchoolPermBlock').querySelectorAll('.kamPermBox').forEach((b) => (b.checked = true));
      });
    });
    document.querySelectorAll('.js-clear-all').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.closest('.kamSchoolPermBlock').querySelectorAll('.kamPermBox').forEach((b) => (b.checked = false));
      });
    });

    document.querySelectorAll('.kamAssignForm').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const kamId = form.getAttribute('data-kam-id');
        const assignments = [];
        form.querySelectorAll('.kamSchoolPermBlock').forEach((block) => {
          const checked = block.querySelector('.kamSchoolCheck').checked;
          if (!checked) return;
          const permissions = {};
          block.querySelectorAll('.kamPermBox').forEach((box) => {
            permissions[box.dataset.perm] = box.checked;
          });
          assignments.push({ school_id: Number(block.dataset.schoolId), permissions });
        });
        try {
          await api().put(`/api/kams/${kamId}/assignments`, { assignments });
          toast('School assignments and explicit permissions saved.');
          renderKams(root);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  }

  // =========================================================================
  // 6. PRODUCTS MANAGEMENT (Admin)
  // =========================================================================
  async function renderProducts(root) {
    const { esc, badge, toast } = app();
    const { products } = await api().get('/api/products');

    root.innerHTML = `
      <div class="card">
        <div class="card-header"><h2 class="card-title">Add Uniform Product</h2></div>
        <div class="card-body">
          <form id="addProductForm" class="form-grid-3">
            <div class="form-group"><label>Product Code *</label><input type="text" name="product_code" required placeholder="PRD-SOCKS"></div>
            <div class="form-group"><label>Product Name *</label><input type="text" name="product_name" required placeholder="School Socks"></div>
            <div class="form-group">
              <label>Category</label>
              <select name="category">
                <option>Topwear</option><option>Bottomwear</option><option>Outerwear</option><option>Sports</option><option>Accessories</option>
              </select>
            </div>
            <div class="form-group"><label>Unit Price (INR)</label><input type="number" step="0.01" min="0" name="unit_price" value="0.00"></div>
            <div class="form-group"><label>Description</label><input type="text" name="description"></div>
            <div class="form-group" style="display:flex;align-items:flex-end;"><button type="submit" class="btn btn-primary">+ Add Product</button></div>
          </form>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h2 class="card-title">Product Catalog (${products.length})</h2></div>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Code</th><th>Product Name</th><th>Category</th><th>Description</th><th>Price</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              ${products
                .map(
                  (p) => `<tr>
                  <td class="fw-600">${esc(p.product_code)}</td>
                  <td class="fw-600">${esc(p.product_name)}</td>
                  <td>${esc(p.category)}</td>
                  <td class="text-muted">${esc(p.description || '—')}</td>
                  <td>&#8377;${Number(p.unit_price).toFixed(2)}</td>
                  <td>${badge(p.is_active ? 'Active' : 'Inactive')}</td>
                  <td><button type="button" class="btn btn-outline btn-sm toggleProdBtn" data-id="${p.id}">${p.is_active ? 'Deactivate' : 'Activate'}</button></td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>`;

    document.getElementById('addProductForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api().post('/api/products', Object.fromEntries(fd.entries()));
        toast('Product added.');
        renderProducts(root);
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    document.querySelectorAll('.toggleProdBtn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api().put(`/api/products/${btn.dataset.id}/toggle`, {});
          toast('Product status updated.');
          renderProducts(root);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  }

  // =========================================================================
  // 7. ORDERS (Admin Create + Archive | All Roles Filter & View)
  // =========================================================================
  async function renderOrders(root, user, initialParams = new URLSearchParams()) {
    const { esc, badge, fmtDate, todayIso, toast } = app();
    const [schoolsRes, prodRes] = await Promise.all([
      user.role === 'admin' ? api().get('/api/schools') : Promise.resolve({ schools: [] }),
      api().get('/api/products?active=1'),
    ]);
    const schools = schoolsRes.schools;
    const { products, academicYears } = prodRes;

    const createPanel =
      user.role === 'admin'
        ? `<div class="card">
            <div class="card-header">
              <h2 class="card-title">Create Student Uniform Order</h2>
              <span class="small text-muted">Each selected product gets independent measurement &amp; delivery tracking</span>
            </div>
            <div class="card-body">
              <form id="createOrderForm">
                <div class="form-grid-3">
                  <div class="form-group">
                    <label>School *</label>
                    <select id="ordSchoolSel" name="school_id" required>
                      <option value="">-- Select School --</option>
                      ${schools.map((s) => `<option value="${s.id}">${esc(s.school_name)}</option>`).join('')}
                    </select>
                  </div>
                  <div class="form-group">
                    <label>Student *</label>
                    <select id="ordStudentSel" name="student_id" required><option value="">Select school first</option></select>
                  </div>
                  <div class="form-group">
                    <label>Academic Year *</label>
                    <select name="academic_year_id" required>
                      ${academicYears.map((ay) => `<option value="${ay.id}" ${ay.is_current ? 'selected' : ''}>${esc(ay.year_label)}</option>`).join('')}
                    </select>
                  </div>
                  <div class="form-group"><label>Order Date *</label><input type="date" name="order_date" value="${todayIso()}" required></div>
                  <div class="form-group"><label>Expected Delivery</label><input type="date" name="expected_delivery_date"></div>
                  <div class="form-group"><label>Notes</label><input type="text" name="notes" placeholder="Optional"></div>
                </div>
                <div class="form-group" style="margin-top:14px;">
                  <label>Select Products &amp; Quantities *</label>
                  <div class="checkbox-grid">
                    ${products
                      .map(
                        (p) => `<div class="checkbox-item" style="justify-content:space-between;background:#fff;padding:6px 8px;border:1px solid var(--color-border);border-radius:4px;">
                        <span>${esc(p.product_name)}</span>
                        <input type="number" class="ordQtyInput" data-pid="${p.id}" min="0" max="20" value="0" style="width:56px;padding:4px 6px;">
                      </div>`
                      )
                      .join('')}
                  </div>
                </div>
                <button type="submit" class="btn btn-primary">Create Student Order</button>
              </form>
            </div>
          </div>`
        : '';

    root.innerHTML = `
      ${createPanel}
      <form id="orderFilterForm" class="filter-bar">
        ${
          user.role !== 'principal'
            ? `<div class="filter-field"><label>School</label>
                <select name="school_id">
                  <option value="">All Schools</option>
                  ${schools.map((s) => `<option value="${s.id}" ${initialParams.get('school_id') == s.id ? 'selected' : ''}>${esc(s.school_name)}</option>`).join('')}
                </select></div>`
            : ''
        }
        <div class="filter-field"><label>Class</label><input type="text" name="class_name" placeholder="Grade 5"></div>
        <div class="filter-field"><label>Product</label>
          <select name="product_id">
            <option value="">All Products</option>
            ${products.map((p) => `<option value="${p.id}">${esc(p.product_name)}</option>`).join('')}
          </select>
        </div>
        <div class="filter-field"><label>Search</label><input type="text" name="q" placeholder="Student, ID, Order #"></div>
        <div class="filter-actions">
          <button type="submit" class="btn btn-primary btn-sm">Filter</button>
          <button type="button" id="resetOrderFilters" class="btn btn-outline btn-sm">Reset</button>
        </div>
      </form>
      <div class="card">
        <div class="card-header"><h2 class="card-title" id="orderListTitle">Order Line Items</h2></div>
        <div class="table-wrap" id="ordersTableWrap"><div class="empty-state">Loading orders...</div></div>
      </div>`;

    async function loadOrdersTable() {
      const fd = new FormData(document.getElementById('orderFilterForm'));
      const qs = new URLSearchParams();
      for (const [k, v] of fd.entries()) if (v) qs.set(k, v);
      const { items } = await api().get(`/api/orders?${qs.toString()}`);
      document.getElementById('orderListTitle').textContent = `Order Line Items (${items.length})`;
      const wrap = document.getElementById('ordersTableWrap');
      if (!items.length) {
        wrap.innerHTML = '<div class="empty-state">No orders found matching filters.</div>';
        return;
      }
      wrap.innerHTML = `
        <table class="data-table">
          <thead>
            <tr>
              <th>Order #</th><th>School</th><th>Student</th><th>Class / Sec</th><th>Product (Qty)</th>
              <th>Measurement</th><th>Delivery</th><th>Dates</th>${user.role === 'admin' ? '<th>Action</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${items
              .map(
                (r) => `<tr>
                <td class="fw-600">${esc(r.order_number)}</td>
                <td><div class="fw-600">${esc(r.school_name)}</div><div class="small text-muted">${esc(r.year_label)}</div></td>
                <td><div>${esc(r.student_name)}</div><div class="small text-muted">${esc(r.admission_no)}</div></td>
                <td>${esc(r.class_name)} - ${esc(r.section_name)}</td>
                <td class="fw-600">${esc(r.product_name)} &times; ${r.quantity}</td>
                <td>${badge(r.measurement_status)}<div class="small text-muted">${fmtDate(r.measurement_date, '')}</div></td>
                <td>${badge(r.delivery_status)}<div class="small text-muted">${fmtDate(r.actual_delivery_date, '')}</div></td>
                <td class="small"><div>Ord: ${fmtDate(r.order_date)}</div><div class="text-muted">Exp: ${fmtDate(r.expected_delivery_date)}</div></td>
                ${
                  user.role === 'admin'
                    ? `<td><button type="button" class="btn btn-outline btn-sm archiveOrderBtn" data-oid="${r.order_id}">Archive</button></td>`
                    : ''
                }
              </tr>`
              )
              .join('')}
          </tbody>
        </table>`;

      wrap.querySelectorAll('.archiveOrderBtn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!confirm('Archive this order? Related delivery and issue history will be preserved.')) return;
          try {
            const res = await api().del(`/api/orders/${btn.dataset.oid}`);
            toast(res.message);
            loadOrdersTable();
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      });
    }

    if (user.role === 'admin') {
      document.getElementById('ordSchoolSel').addEventListener('change', async (e) => {
        const sid = e.target.value;
        const stSel = document.getElementById('ordStudentSel');
        if (!sid) {
          stSel.innerHTML = '<option value="">Select school first</option>';
          return;
        }
        stSel.innerHTML = '<option value="">Loading students...</option>';
        const det = await api().get(`/api/schools/${sid}`);
        const activeStudents = det.students.filter((student) => !student.exit_date);
        stSel.innerHTML = activeStudents.length
          ? '<option value="">-- Select Student --</option>' +
            activeStudents
              .map((st) => `<option value="${st.id}">${esc(st.student_name)} (${esc(st.admission_no)}) — ${esc(st.class_name)}-${esc(st.section_name)}</option>`)
              .join('')
          : '<option value="">No students registered in this school</option>';
      });

      document.getElementById('createOrderForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const items = [];
        document.querySelectorAll('.ordQtyInput').forEach((inp) => {
          const qty = Number(inp.value || 0);
          if (qty > 0) items.push({ product_id: Number(inp.dataset.pid), quantity: qty });
        });
        try {
          const res = await api().post('/api/orders', {
            school_id: Number(fd.get('school_id')),
            student_id: Number(fd.get('student_id')),
            academic_year_id: Number(fd.get('academic_year_id')),
            order_date: fd.get('order_date'),
            expected_delivery_date: fd.get('expected_delivery_date'),
            notes: fd.get('notes'),
            items,
          });
          toast(`Order ${res.order_number} created successfully.`);
          e.target.reset();
          loadOrdersTable();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    document.getElementById('orderFilterForm').addEventListener('submit', (e) => {
      e.preventDefault();
      loadOrdersTable();
    });
    document.getElementById('resetOrderFilters').addEventListener('click', () => {
      document.getElementById('orderFilterForm').reset();
      loadOrdersTable();
    });

    await loadOrdersTable();
  }

  // =========================================================================
  // 8. MEASUREMENTS (Independent Per Student & Product)
  // =========================================================================
  async function renderMeasurements(root, user) {
    const { esc, badge, fmtDate, toast } = app();
    const [schoolsRes, { products }] = await Promise.all([
      user.role === 'admin' ? api().get('/api/schools') : Promise.resolve({ schools: [] }),
      api().get('/api/products'),
    ]);
    const schools = schoolsRes.schools;
    const canEdit = user.role === 'admin';

    root.innerHTML = `
      <div class="stats-grid" id="measStats"></div>
      <form id="measFilterForm" class="filter-bar">
        ${
          user.role !== 'principal'
            ? `<div class="filter-field"><label>School</label>
                <select name="school_id"><option value="">All Schools</option>${schools.map((s) => `<option value="${s.id}">${esc(s.school_name)}</option>`).join('')}</select></div>`
            : ''
        }
        <div class="filter-field"><label>Class</label><input type="text" name="class_name" placeholder="Grade 5"></div>
        <div class="filter-field"><label>Section</label><input type="text" name="section_name" placeholder="A"></div>
        <div class="filter-field"><label>Status</label>
          <select name="measurement_status"><option value="">All</option>${MEAS_STATUSES.map((st) => `<option>${st}</option>`).join('')}</select>
        </div>
        <div class="filter-field"><label>Product</label>
          <select name="product_id"><option value="">All Products</option>${products.map((p) => `<option value="${p.id}">${esc(p.product_name)}</option>`).join('')}</select>
        </div>
        <div class="filter-actions">
          <button type="submit" class="btn btn-primary btn-sm">Filter</button>
          <button type="button" id="resetMeas" class="btn btn-outline btn-sm">Reset</button>
        </div>
      </form>
      <div class="card">
        <div class="card-header"><h2 class="card-title">Measurement Records</h2></div>
        <div class="table-wrap" id="measTableWrap"></div>
      </div>`;

    async function load() {
      const fd = new FormData(document.getElementById('measFilterForm'));
      const qs = new URLSearchParams();
      for (const [k, v] of fd.entries()) if (v) qs.set(k, v);
      const { summary, items } = await api().get(`/api/measurements?${qs.toString()}`);

      document.getElementById('measStats').innerHTML = `
        <div class="stat-card"><div class="stat-label">Total Items</div><div class="stat-value">${summary.total}</div></div>
        <div class="stat-card accent-green"><div class="stat-label">Completed</div><div class="stat-value">${summary.completed}</div><div class="stat-sub">${summary.completion_pct}% done</div></div>
        <div class="stat-card accent-yellow"><div class="stat-label">Pending</div><div class="stat-value">${summary.pending}</div></div>`;

      const wrap = document.getElementById('measTableWrap');
      if (!items.length) {
        wrap.innerHTML = '<div class="empty-state">No measurement records found.</div>';
        return;
      }

      wrap.innerHTML = `
        <table class="data-table">
          <thead>
            <tr>
              <th>Student</th><th>ID</th><th>School</th><th>Class / Sec</th><th>Product</th><th>Status</th>
              <th>${canEdit ? 'Update Measurement' : 'Measurement Date'}</th>
            </tr>
          </thead>
          <tbody>
            ${items
              .map(
                (r) => `<tr>
                <td class="fw-600">${esc(r.student_name)}</td>
                <td>${esc(r.admission_no)}</td>
                <td>${esc(r.school_name)}</td>
                <td>${esc(r.class_name)}-${esc(r.section_name)}</td>
                <td class="fw-600">${esc(r.product_name)}</td>
                <td class="js-badge">${badge(r.measurement_status)}</td>
                <td>
                  ${
                    canEdit
                      ? `<form class="actions-row measRowForm" data-id="${r.order_item_id}">
                          <select name="status" class="input-inline">${MEAS_STATUSES.map((st) => `<option ${r.measurement_status === st ? 'selected' : ''}>${st}</option>`).join('')}</select>
                          <input type="date" name="measurement_date" class="input-inline" value="${esc(r.measurement_date || '')}">
                          <input type="text" name="size_details" class="input-inline" value="${esc(r.size_details || '')}" placeholder="Size note" style="width:105px">
                          <button type="submit" class="btn btn-primary btn-sm">Save</button>
                        </form>`
                      : esc(fmtDate(r.measurement_date))
                  }
                </td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>`;

      wrap.querySelectorAll('.measRowForm').forEach((form) => {
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fdRow = new FormData(form);
          try {
            const res = await api().put(`/api/measurements/${form.dataset.id}`, {
              status: fdRow.get('status'),
              measurement_date: fdRow.get('measurement_date'),
              size_details: fdRow.get('size_details'),
            });
            toast('Measurement updated.');
            load();
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      });
    }

    document.getElementById('measFilterForm').addEventListener('submit', (e) => {
      e.preventDefault();
      load();
    });
    document.getElementById('resetMeas').addEventListener('click', () => {
      document.getElementById('measFilterForm').reset();
      load();
    });
    await load();
  }

  // =========================================================================
  // 9. DELIVERIES (Independent Per Product; Unlocks Issues ONLY on Delivered)
  // =========================================================================
  async function renderDeliveries(root, user) {
    const { esc, badge, fmtDate, toast } = app();
    const [schoolsRes, { products }] = await Promise.all([
      user.role === 'admin' ? api().get('/api/schools') : Promise.resolve({ schools: [] }),
      api().get('/api/products'),
    ]);
    const schools = schoolsRes.schools;
    const canEdit = user.role === 'admin';

    root.innerHTML = `
      <form id="delivFilterForm" class="filter-bar">
        ${
          user.role !== 'principal'
            ? `<div class="filter-field"><label>School</label>
                <select name="school_id"><option value="">All Schools</option>${schools.map((s) => `<option value="${s.id}">${esc(s.school_name)}</option>`).join('')}</select></div>`
            : ''
        }
        <div class="filter-field"><label>Product</label>
          <select name="product_id"><option value="">All Products</option>${products.map((p) => `<option value="${p.id}">${esc(p.product_name)}</option>`).join('')}</select>
        </div>
        <div class="filter-field"><label>Status</label>
          <select name="delivery_status"><option value="">All Statuses</option>${DELIV_STATUSES.map((st) => `<option>${st}</option>`).join('')}</select>
        </div>
        <div class="filter-field"><label>Search</label><input type="text" name="q" placeholder="Student / ID"></div>
        <div class="filter-actions">
          <button type="submit" class="btn btn-primary btn-sm">Filter</button>
          <button type="button" id="resetDeliv" class="btn btn-outline btn-sm">Reset</button>
        </div>
      </form>
      <div class="card">
        <div class="card-header">
          <h2 class="card-title" id="delivTitle">Independent Product Deliveries</h2>
          <span class="small text-muted">Issue reporting activates individually per product ONLY when status is "Delivered"</span>
        </div>
        <div class="table-wrap" id="delivTableWrap"></div>
      </div>`;

    async function load() {
      const fd = new FormData(document.getElementById('delivFilterForm'));
      const qs = new URLSearchParams();
      for (const [k, v] of fd.entries()) if (v) qs.set(k, v);
      const { items } = await api().get(`/api/deliveries?${qs.toString()}`);
      document.getElementById('delivTitle').textContent = `Independent Product Deliveries (${items.length})`;
      const wrap = document.getElementById('delivTableWrap');
      if (!items.length) {
        wrap.innerHTML = '<div class="empty-state">No delivery records found.</div>';
        return;
      }

      wrap.innerHTML = `
        <table class="data-table">
          <thead>
            <tr>
              <th>Student</th><th>School</th><th>Product</th><th>Order Date</th>
              <th>Status</th><th>Issue Access</th><th>${canEdit ? 'Update Delivery' : 'Expected / Actual'}</th>
            </tr>
          </thead>
          <tbody>
            ${items
              .map((r) => {
                const issueCell = Number(r.alteration_eligible) === 1
                  ? user.role === 'admin'
                    ? badge('Available')
                    : `<a href="#issues?order_item_id=${r.order_item_id}" class="btn btn-magenta btn-sm">Raise Issue</a>`
                  : badge(r.delivery_status === 'Delivered' && r.actual_delivery_date ? 'Window closed' : 'Not available');
                return `<tr>
                  <td><div class="fw-600">${esc(r.student_name)}</div><div class="small text-muted">${esc(r.class_name)}-${esc(r.section_name)}</div></td>
                  <td>${esc(r.school_name)}</td>
                  <td class="fw-600">${esc(r.product_name)}</td>
                  <td>${fmtDate(r.order_date)}</td>
                  <td>${badge(r.delivery_status)}</td>
                  <td>${issueCell}</td>
                  <td>
                    ${
                      canEdit && Number(r.is_top_up)
                        ? `<a href="#top-ups?school_id=${r.school_id}" class="btn btn-outline btn-sm">Update top-up quantities</a>`
                        : canEdit
                        ? `<form class="actions-row delivRowForm" data-id="${r.order_item_id}">
                            <select name="status" class="input-inline">${DELIV_STATUSES.map((st) => `<option ${r.delivery_status === st ? 'selected' : ''}>${st}</option>`).join('')}</select>
                            <input type="date" name="expected_delivery_date" class="input-inline" value="${esc(r.expected_delivery_date || '')}" title="Expected">
                            <input type="date" name="actual_delivery_date" class="input-inline" value="${esc(r.actual_delivery_date || '')}" title="Actual Delivered">
                            <button type="submit" class="btn btn-primary btn-sm">Save</button>
                          </form>`
                        : `<div class="small">Exp: ${fmtDate(r.expected_delivery_date)}<br>Act: ${fmtDate(r.actual_delivery_date)}</div>`
                    }
                  </td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>`;

      wrap.querySelectorAll('.delivRowForm').forEach((form) => {
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fdRow = new FormData(form);
          try {
            await api().put(`/api/deliveries/${form.dataset.id}`, {
              status: fdRow.get('status'),
              expected_delivery_date: fdRow.get('expected_delivery_date'),
              actual_delivery_date: fdRow.get('actual_delivery_date'),
            });
            toast('Delivery status updated.');
            load();
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      });
    }

    document.getElementById('delivFilterForm').addEventListener('submit', (e) => {
      e.preventDefault();
      load();
    });
    document.getElementById('resetDeliv').addEventListener('click', () => {
      document.getElementById('delivFilterForm').reset();
      load();
    });
    await load();
  }

  // =========================================================================
  // 10. POST-DELIVERY ISSUES (Strictly Within 10 days of delivery + Image Upload)
  // =========================================================================
  async function renderIssues(root, user, initialParams = new URLSearchParams()) {
    const { esc, badge, fmtDate, todayIso, toast } = app();
    const preItem = initialParams.get('order_item_id') || '';

    const [eligibleRes, schoolsRes] = await Promise.all([
      user.role !== 'admin' ? api().get('/api/issues/eligible-items') : Promise.resolve({ items: [] }),
      user.role === 'admin' ? api().get('/api/schools') : Promise.resolve({ schools: [] }),
    ]);

    const raisePanel =
      user.role !== 'admin'
        ? `<div class="card">
            <div class="card-header">
              <h2 class="card-title">Raise Issue Against Delivered Product</h2>
              <span class="badge badge-green">Within 10 days of delivery</span>
            </div>
            <div class="card-body">
              ${
                eligibleRes.items.length
                  ? `<form id="raiseIssueForm" enctype="multipart/form-data">
                      <div class="form-grid">
                        <div class="form-group form-span-2">
                          <label>Student &amp; Delivered Product *</label>
                          <select name="order_item_id" required>
                            <option value="">-- Select Delivered Product --</option>
                            ${eligibleRes.items
                              .map(
                                (it) =>
                                  `<option value="${it.order_item_id}" ${String(preItem) === String(it.order_item_id) ? 'selected' : ''}>${esc(it.school_name)} | ${esc(it.student_name)} (${esc(it.class_name)}-${esc(it.section_name)}) — ${esc(it.product_name)} [Report by ${fmtDate(it.alteration_deadline)}]</option>`
                              )
                              .join('')}
                          </select>
                          <div class="form-hint">Only products marked "Delivered" appear here. Pending or Processing items remain locked.</div>
                        </div>
                        <div class="form-group">
                          <label>Issue Category *</label>
                          <select name="category" required>
                            <option value="">-- Select Category --</option>
                            ${ISSUE_CATS.map((c) => `<option>${c}</option>`).join('')}
                          </select>
                        </div>
                        <div class="form-group form-span-2"><label>Issue Description *</label><textarea name="description" rows="2" required placeholder="Describe fitting, stitching, or fabric issue..."></textarea></div>
                        <div class="form-group form-span-2"><label>Optional Image Attachment (JPG, PNG, WEBP — max 3 MB)</label><input type="file" name="attachment" accept="image/jpeg,image/png,image/webp"></div>
                      </div>
                      <div style="margin-top:14px;"><button type="submit" id="submitIssueBtn" class="btn btn-magenta">Submit Post-Delivery Issue</button></div>
                    </form>`
                  : '<div class="empty-state">No delivered products are within the alteration window yet. Issue reporting activates per product only after delivery.</div>'
              }
            </div>
          </div>`
        : '';

    root.innerHTML = `
      ${raisePanel}
      <form id="issueFilterForm" class="filter-bar">
        ${
          user.role !== 'principal'
            ? `<div class="filter-field"><label>School</label>
                <select name="school_id"><option value="">All Schools</option>${schoolsRes.schools.map((s) => `<option value="${s.id}">${esc(s.school_name)}</option>`).join('')}</select></div>`
            : ''
        }
        <div class="filter-field"><label>Category</label>
          <select name="category"><option value="">All Categories</option>${ISSUE_CATS.map((c) => `<option>${c}</option>`).join('')}</select>
        </div>
        <div class="filter-field"><label>Status</label>
          <select name="status"><option value="">All Statuses</option>${ISSUE_STATUSES.map((st) => `<option>${st}</option>`).join('')}</select>
        </div>
        <div class="filter-actions">
          <button type="submit" class="btn btn-primary btn-sm">Filter</button>
          <button type="button" id="resetIssues" class="btn btn-outline btn-sm">Reset</button>
        </div>
      </form>
      <div class="card">
        <div class="card-header"><h2 class="card-title" id="issueCountTitle">Reported Issues</h2></div>
        <div class="card-body" id="issuesListWrap"></div>
      </div>`;

    async function loadIssues() {
      const fd = new FormData(document.getElementById('issueFilterForm'));
      const qs = new URLSearchParams();
      for (const [k, v] of fd.entries()) if (v) qs.set(k, v);
      const { issues, assignees } = await api().get(`/api/issues?${qs.toString()}`);
      document.getElementById('issueCountTitle').textContent = `Reported Issues (${issues.length})`;
      const wrap = document.getElementById('issuesListWrap');

      if (!issues.length) {
        wrap.innerHTML = '<div class="empty-state">No issues match the selected filters.</div>';
        return;
      }

      wrap.innerHTML = issues
        .map(
          (iss) => `<div style="border:1px solid var(--color-border);border-radius:6px;padding:15px;margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
            <div>
              <span class="fw-600">${esc(iss.issue_code)}</span> &nbsp;${badge(iss.status)} <span class="badge badge-neutral">${esc(iss.category)}</span>
            </div>
            <div class="small text-muted">Reported ${fmtDate(iss.reported_date)} by ${esc(iss.reported_by_name)} | Delivered ${fmtDate(iss.actual_delivery_date)} ${alterationGoodBadge(iss)}</div>
            <div>${alterationResolution(iss)}</div>
          </div>

          <div class="info-grid" style="margin-bottom:8px;">
            <div><div class="info-item-label">School</div><div class="info-item-value">${esc(iss.school_name)}</div></div>
            <div><div class="info-item-label">Student</div><div class="info-item-value">${esc(iss.student_name)} (${esc(iss.class_name)}-${esc(iss.section_name)})</div></div>
            <div><div class="info-item-label">Delivered Product</div><div class="info-item-value">${esc(iss.product_name)}</div></div>
            <div><div class="info-item-label">Assigned To</div><div class="info-item-value">${esc(iss.assigned_to_name || 'Unassigned')}</div></div>
          </div>

          <p style="margin:6px 0 8px;"><strong>Description:</strong> ${esc(iss.description)}</p>
          ${iss.resolution_remarks ? `<div class="alert alert-success" style="margin:6px 0 10px;padding:8px 12px;"><span><strong>Resolution Update:</strong> ${esc(iss.resolution_remarks)}</span></div>` : ''}
          ${iss.attachment_path ? `<a href="${esc(iss.attachment_path)}" target="_blank" rel="noopener"><img src="${esc(iss.attachment_path)}" alt="Attachment" class="issue-thumb"></a>` : ''}

          ${
            user.role === 'admin'
              ? `<form class="form-grid-3 adminIssueForm" data-id="${iss.id}" style="background:#FAFAFA;padding:12px;border-radius:6px;border:1px solid var(--color-border);margin:10px 0;">
                  <div class="form-group">
                    <label>Status</label>
                    <select name="status">${ISSUE_STATUSES.map((st) => `<option ${iss.status === st ? 'selected' : ''}>${st}</option>`).join('')}</select>
                  </div>
                  <div class="form-group">
                    <label>Assign Responsibility</label>
                    <select name="assigned_to">
                      <option value="0">-- Unassigned --</option>
                      ${assignees.map((a) => `<option value="${a.id}" ${Number(iss.assigned_to) === Number(a.id) ? 'selected' : ''}>${esc(a.full_name)} (${esc(a.role_name)})</option>`).join('')}
                    </select>
                  </div>
                  <div class="form-group"><label>Resolution Remarks</label><input type="text" name="resolution_remarks" value="${esc(iss.resolution_remarks || '')}" placeholder="Resolution note..."></div>
                  <div><button type="submit" class="btn btn-primary btn-sm">Update Issue</button></div>
                </form>`
              : ''
          }

          ${
            iss.history && iss.history.length
              ? `<details style="margin-top:8px;">
                  <summary class="small fw-600" style="cursor:pointer;">Issue History (${iss.history.length})</summary>
                  <ul class="timeline" style="margin-top:6px;">
                    ${iss.history
                      .map(
                        (h) => `<li>
                        <span class="fw-600">${esc(h.new_status)}</span>
                        <span class="small text-muted">by ${esc(h.full_name)} on ${esc(h.created_at)}</span>
                        ${h.remarks ? `<div class="small">${esc(h.remarks)}</div>` : ''}
                      </li>`
                      )
                      .join('')}
                  </ul>
                </details>`
              : ''
          }
        </div>`
        )
        .join('');

      wrap.querySelectorAll('.adminIssueForm').forEach((form) => {
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fdRow = new FormData(form);
          try {
            await api().put(`/api/issues/${form.dataset.id}`, {
              status: fdRow.get('status'),
              assigned_to: Number(fdRow.get('assigned_to') || 0),
              resolution_remarks: fdRow.get('resolution_remarks'),
            });
            toast('Issue updated and logged in history.');
            loadIssues();
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      });
    }

    document.getElementById('raiseIssueForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('submitIssueBtn');
      btn.disabled = true;
      btn.textContent = 'Submitting...';
      try {
        const res = await api().postForm('/api/issues', new FormData(e.target));
        toast(res.reported_good ? `Good · issue ${res.issue_code} reported within 4 days.` : `Issue ${res.issue_code} submitted successfully.`);
        e.target.reset();
        loadIssues();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Submit Post-Delivery Issue';
      }
    });

    document.getElementById('issueFilterForm').addEventListener('submit', (e) => {
      e.preventDefault();
      loadIssues();
    });
    document.getElementById('resetIssues').addEventListener('click', () => {
      document.getElementById('issueFilterForm').reset();
      loadIssues();
    });

    await loadIssues();
  }

  // =========================================================================
  // 11. REPORTS (CSV + Printable PDF, Strictly Role-Scoped)
  // =========================================================================
  async function renderReports(root, user) {
    const { esc } = app();
    const [schoolsRes, { products, academicYears }] = await Promise.all([
      user.role === 'admin' ? api().get('/api/schools') : Promise.resolve({ schools: [] }),
      api().get('/api/products'),
    ]);
    const schools = schoolsRes.schools;

    const types = [
      { key: 'student', title: 'Student Report', desc: 'Student directory, admission numbers, and class-wise details.' },
      { key: 'measurement', title: 'Measurement Report', desc: 'Completed and pending measurements per student and product.' },
      { key: 'product', title: 'Product Report', desc: 'Product-wise order quantities and independent delivery statuses.' },
      { key: 'issue', title: 'Issue Report', desc: 'Post-delivery issue categories, dates, assignees, and resolution status.' },
      { key: 'overall', title: 'Overall School Report', desc: 'Combined school-level statistics across all modules.' },
    ];

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Generate Live Reports</h2>
          <span class="small text-muted">Generated directly from MySQL records (${esc(user.role_name)} scope)</span>
        </div>
        <div class="card-body">
          <form id="reportForm">
            <div class="form-grid-3">
              <div class="form-group">
                <label>Report Type *</label>
                <select name="type" required>${types.map((t) => `<option value="${t.key}">${esc(t.title)}</option>`).join('')}</select>
              </div>
              ${
                user.role !== 'principal'
                  ? `<div class="form-group"><label>School</label>
                      <select name="school_id"><option value="">All Accessible Schools</option>${schools.map((s) => `<option value="${s.id}">${esc(s.school_name)}</option>`).join('')}</select></div>`
                  : ''
              }
              <div class="form-group">
                <label>Academic Year</label>
                <select name="academic_year_id"><option value="">All Years</option>${academicYears.map((ay) => `<option value="${ay.id}">${esc(ay.year_label)}</option>`).join('')}</select>
              </div>
              <div class="form-group"><label>Class</label><input type="text" name="class_name" placeholder="Grade 5"></div>
              <div class="form-group"><label>Section</label><input type="text" name="section_name" placeholder="A"></div>
              <div class="form-group">
                <label>Product</label>
                <select name="product_id"><option value="">All Products</option>${products.map((p) => `<option value="${p.id}">${esc(p.product_name)}</option>`).join('')}</select>
              </div>
              <div class="form-group"><label>Date From</label><input type="date" name="date_from"></div>
              <div class="form-group"><label>Date To</label><input type="date" name="date_to"></div>
            </div>
            <div class="actions-row" style="margin-top:18px;">
              <button type="button" id="btnExportCsv" class="btn btn-primary">Download Excel CSV</button>
              <button type="button" id="btnExportPdf" class="btn btn-dark">Open Printable PDF Report</button>
            </div>
          </form>
        </div>
      </div>

      <div class="grid-3">
        ${types
          .map(
            (t) => `<div class="card"><div class="card-body">
            <h3 class="card-title" style="margin-bottom:6px;">${esc(t.title)}</h3>
            <p class="small text-muted" style="margin:0 0 12px;">${esc(t.desc)}</p>
            <div class="actions-row">
              <a href="/api/reports/export?type=${t.key}&format=csv" class="btn btn-outline btn-sm">Quick CSV</a>
              <a href="/api/reports/export?type=${t.key}&format=html" target="_blank" class="btn btn-outline btn-sm">Quick PDF</a>
            </div>
          </div></div>`
          )
          .join('')}
      </div>`;

    function buildExportUrl(format) {
      const fd = new FormData(document.getElementById('reportForm'));
      const qs = new URLSearchParams();
      qs.set('format', format);
      for (const [k, v] of fd.entries()) if (v) qs.set(k, v);
      return `/api/reports/export?${qs.toString()}`;
    }

    document.getElementById('btnExportCsv').addEventListener('click', () => {
      window.location.href = buildExportUrl('csv');
    });
    document.getElementById('btnExportPdf').addEventListener('click', () => {
      window.open(buildExportUrl('html'), '_blank', 'noopener');
    });
  }

  // =========================================================================
  // HIERARCHICAL KAM VIEWS:
  //   My Assigned School -> Classes -> Sections -> Students -> Student Profile -> Add Product
  // =========================================================================

  function renderKamSchoolCardsBlock(root, schools, title) {
    const { esc } = app();
    const singleLabel = schools.length === 1 ? 'My School Workspace' : `${title} (${schools.length})`;
    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">${esc(singleLabel)}</h2>
          ${schools.length > 1 ? '<input type="text" id="kamSchoolSearch" class="input-inline" placeholder="Search assigned school...">' : ''}
        </div>
        <div class="card-body">
          ${
            schools.length
              ? `<div class="${schools.length === 1 ? '' : 'grid-2'}" id="kamSchoolsGrid">
                  ${schools
                    .map(
                      (s) => `<div class="card kamSchoolCard" style="margin-bottom:0;cursor:${s.permissions.can_view_school ? 'pointer' : 'default'};" data-school-id="${s.id}" data-can-open="${s.permissions.can_view_school ? '1' : '0'}">
                      <div class="card-header">
                        <div>
                          <div class="card-title">${esc(s.school_name)}</div>
                          <div class="small text-muted">${esc(s.school_code)} &bull; ${esc(s.contact_person || '')}</div>
                        </div>
                        ${
                          s.permissions.can_view_school
                            ? `<a href="#orders/school/${s.id}" class="btn btn-primary btn-sm">Open School Workspace &rarr;</a>`
                            : '<span class="badge badge-neutral">View Restricted</span>'
                        }
                      </div>
                      <div class="card-body">
                        <div class="info-grid">
                          <div><div class="info-item-label">Total Classes</div><div class="info-item-value">${s.total_classes}</div></div>
                          <div><div class="info-item-label">Total Students</div><div class="info-item-value">${s.total_students}</div></div>
                          <div><div class="info-item-label">Measurement Completed</div><div class="info-item-value" style="color:var(--color-green-dark);">${s.measurements_completed}</div></div>
                          <div><div class="info-item-label">Measurement Pending</div><div class="info-item-value">${s.measurements_pending}</div></div>
                          <div><div class="info-item-label">Products Delivered</div><div class="info-item-value" style="color:var(--color-green-dark);">${s.products_delivered}</div></div>
                          <div><div class="info-item-label">Products Pending</div><div class="info-item-value">${s.products_pending}</div></div>
                        </div>
                      </div>
                    </div>`
                    )
                    .join('')}
                </div>`
              : '<div class="empty-state">No schools are currently assigned to your account. Contact SoCo Admin.</div>'
          }
        </div>
      </div>`;

    document.getElementById('kamSchoolSearch')?.addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      document.querySelectorAll('.kamSchoolCard').forEach((card) => {
        card.style.display = card.textContent.toLowerCase().includes(q) ? '' : 'none';
      });
    });

    document.querySelectorAll('.kamSchoolCard').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('a')) return;
        if (card.dataset.canOpen === '1') {
          window.location.hash = `#orders/school/${card.dataset.schoolId}`;
        }
      });
    });
  }

  async function renderKamDashboard(root) {
    const { schools } = await api().get('/api/kam/schools');
    renderKamSchoolCardsBlock(root, schools, 'My Assigned Schools');
  }

  async function renderKamOrders(root) {
    const { schools } = await api().get('/api/kam/schools');
    renderKamSchoolCardsBlock(root, schools, 'Orders — Select Assigned School');
  }

  // LEVEL 2: CLASS MANAGEMENT (School -> Classes)
  async function renderKamClasses(root, schoolId) {
    const { esc, toast } = app();
    const { school, classes, academicYears, permissions: perms } = await api().get(`/api/kam/schools/${schoolId}`);

    const addClassCard = perms.can_manage_classes
      ? `<div class="card" id="kamAddClassCard" style="display:none;">
          <div class="card-header">
            <h2 class="card-title">Add New Class / Grade</h2>
            <button type="button" id="closeAddClassBtn" class="btn btn-outline btn-sm">Close</button>
          </div>
          <div class="card-body">
            <form id="kamAddClassForm" class="form-grid-3">
              <div class="form-group">
                <label>Class Name / Grade *</label>
                <input type="text" name="class_name" required placeholder="e.g. Grade 1, Grade 5, Class 10">
              </div>
              <div class="form-group">
                <label>Academic Year</label>
                <select name="academic_year_id">
                  ${academicYears.map((ay) => `<option value="${ay.id}" ${ay.is_current ? 'selected' : ''}>${esc(ay.year_label)}</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label>Optional Remarks</label>
                <input type="text" name="remarks" placeholder="e.g. Primary Wing">
              </div>
              <div><button type="submit" class="btn btn-primary btn-sm">Create Class</button></div>
            </form>
          </div>
        </div>`
      : '';

    root.innerHTML = `
      <div style="margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <div class="small text-muted">
          <a href="#orders" class="fw-600">My Assigned Schools</a> &nbsp;&rsaquo;&nbsp;
          <span class="fw-600" style="color:var(--color-black);">${esc(school.school_name)}</span> &nbsp;&rsaquo;&nbsp; Classes
        </div>
        <div class="actions-row">
          ${perms.can_manage_classes ? '<button type="button" id="openAddClassBtn" class="btn btn-primary btn-sm">+ Add Class</button>' : ''}
          <a href="#orders" class="btn btn-outline btn-sm">&larr; Assigned Schools</a>
        </div>
      </div>

      ${addClassCard}

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">${esc(school.school_name)} — Classes (${classes.length})</h2>
          <span class="badge badge-neutral">${esc(school.school_code)}</span>
        </div>
        <div class="card-body">
          ${
            classes.length
              ? `<div class="grid-3">
                  ${classes
                    .map(
                      (c) => `<div class="card" style="margin-bottom:0;">
                      <div class="card-body">
                        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:8px;">
                          <div>
                            <div class="card-title">${esc(c.class_name)}</div>
                            <div class="small text-muted">${esc(c.year_label || 'Current Year')}${c.remarks ? ' &bull; ' + esc(c.remarks) : ''}</div>
                          </div>
                          ${
                            perms.can_manage_classes
                              ? `<button type="button" class="btn btn-outline btn-sm js-edit-class" data-cid="${c.id}" data-cname="${esc(c.class_name)}" data-remarks="${esc(c.remarks || '')}" data-ay="${c.academic_year_id || ''}">Edit</button>`
                              : ''
                          }
                        </div>
                        <div class="small text-muted" style="margin-bottom:12px;">
                          <strong>${c.section_count}</strong> Section(s) &bull; <strong>${c.student_count}</strong> Student(s)
                        </div>
                        <a href="#orders/school/${schoolId}/class/${c.id}" class="btn btn-primary btn-sm btn-block">Open Sections &rarr;</a>
                      </div>
                    </div>`
                    )
                    .join('')}
                </div>`
              : '<div class="empty-state">No classes created yet. Click "+ Add Class" to define the school\'s grades.</div>'
          }
        </div>
      </div>`;

    if (perms.can_manage_classes) {
      const card = document.getElementById('kamAddClassCard');
      document.getElementById('openAddClassBtn').addEventListener('click', () => {
        card.style.display = card.style.display === 'none' ? 'block' : 'none';
      });
      document.getElementById('closeAddClassBtn').addEventListener('click', () => {
        card.style.display = 'none';
      });

      document.getElementById('kamAddClassForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api().post(`/api/kam/schools/${schoolId}/classes`, Object.fromEntries(fd.entries()));
          toast('Class created successfully.');
          renderKamClasses(root, schoolId);
        } catch (err) {
          toast(err.message, 'error');
        }
      });

      root.querySelectorAll('.js-edit-class').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const newName = prompt('Edit Class Name / Grade:', btn.dataset.cname);
          if (newName === null || !newName.trim()) return;
          const newRemarks = prompt('Optional Remarks:', btn.dataset.remarks);
          if (newRemarks === null) return;
          try {
            await api().put(`/api/kam/schools/${schoolId}/classes/${btn.dataset.cid}`, {
              class_name: newName.trim(),
              academic_year_id: Number(btn.dataset.ay || 0) || null,
              remarks: newRemarks.trim(),
            });
            toast('Class updated.');
            renderKamClasses(root, schoolId);
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      });
    }
  }

  // LEVEL 3: SECTION MANAGEMENT (Class -> Sections)
  async function renderKamSections(root, schoolId, classId) {
    const { esc, toast } = app();
    const { class_info: cls, sections, permissions: perms } = await api().get(
      `/api/kam/schools/${schoolId}/classes/${classId}/sections`
    );

    const addSectionCard = perms.can_manage_sections
      ? `<div class="card" id="kamAddSecCard" style="display:none;">
          <div class="card-header">
            <h2 class="card-title">Add Section to ${esc(cls.class_name)}</h2>
            <button type="button" id="closeAddSecBtn" class="btn btn-outline btn-sm">Close</button>
          </div>
          <div class="card-body">
            <form id="kamAddSecForm" class="actions-row">
              <input type="text" name="section_name" class="input-inline" required placeholder="e.g. A, B, C" style="width:180px;">
              <button type="submit" class="btn btn-primary btn-sm">Create Section</button>
            </form>
          </div>
        </div>`
      : '';

    root.innerHTML = `
      <div style="margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <div class="small text-muted">
          <a href="#orders" class="fw-600">My Assigned Schools</a> &nbsp;&rsaquo;&nbsp;
          <a href="#orders/school/${schoolId}" class="fw-600">${esc(cls.school_name)}</a> &nbsp;&rsaquo;&nbsp;
          <span class="fw-600" style="color:var(--color-black);">${esc(cls.class_name)}</span> &nbsp;&rsaquo;&nbsp; Sections
        </div>
        <div class="actions-row">
          ${perms.can_manage_sections ? '<button type="button" id="openAddSecBtn" class="btn btn-primary btn-sm">+ Add Section</button>' : ''}
          <a href="#orders/school/${schoolId}" class="btn btn-outline btn-sm">&larr; Back to Classes</a>
        </div>
      </div>

      ${addSectionCard}

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">${esc(cls.class_name)} — Sections (${sections.length})</h2>
        </div>
        <div class="card-body">
          ${
            sections.length
              ? `<div class="grid-3">
                  ${sections
                    .map(
                      (sec) => `<div class="card" style="margin-bottom:0;">
                      <div class="card-body">
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                          <div class="card-title">Section ${esc(sec.section_name)}</div>
                          ${
                            perms.can_manage_sections
                              ? `<button type="button" class="btn btn-outline btn-sm js-edit-sec" data-sid="${sec.id}" data-sname="${esc(sec.section_name)}">Edit</button>`
                              : ''
                          }
                        </div>
                        <div class="small text-muted" style="margin-bottom:12px;">
                          <strong>${sec.student_count}</strong> Student(s) &bull; <strong>${sec.product_count}</strong> Product(s)
                        </div>
                        <a href="#orders/school/${schoolId}/class/${classId}/section/${sec.id}" class="btn btn-primary btn-sm btn-block">Manage Students &rarr;</a>
                      </div>
                    </div>`
                    )
                    .join('')}
                </div>`
              : '<div class="empty-state">No sections added yet. Click "+ Add Section" to create Section A, B, C...</div>'
          }
        </div>
      </div>`;

    if (perms.can_manage_sections) {
      const card = document.getElementById('kamAddSecCard');
      document.getElementById('openAddSecBtn').addEventListener('click', () => {
        card.style.display = card.style.display === 'none' ? 'block' : 'none';
      });
      document.getElementById('closeAddSecBtn').addEventListener('click', () => {
        card.style.display = 'none';
      });

      document.getElementById('kamAddSecForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const section_name = new FormData(e.target).get('section_name');
        try {
          await api().post(`/api/kam/schools/${schoolId}/classes/${classId}/sections`, { section_name });
          toast(`Section ${String(section_name).toUpperCase()} added.`);
          renderKamSections(root, schoolId, classId);
        } catch (err) {
          toast(err.message, 'error');
        }
      });

      root.querySelectorAll('.js-edit-sec').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const newName = prompt('Edit Section Name:', btn.dataset.sname);
          if (newName === null || !newName.trim()) return;
          try {
            await api().put(`/api/kam/schools/${schoolId}/classes/${classId}/sections/${btn.dataset.sid}`, {
              section_name: newName.trim(),
            });
            toast('Section updated.');
            renderKamSections(root, schoolId, classId);
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      });
    }
  }

  // LEVEL 4: SECTION STUDENTS (Manual Add + Excel Upload + Clickable Student Profiles)
  async function renderKamSectionStudents(root, schoolId, classId, sectionId) {
    const { esc, badge, toast } = app();
    const { context: ctx, students, permissions: perms } = await api().get(
      `/api/kam/schools/${schoolId}/classes/${classId}/sections/${sectionId}/students`
    );

    const addManualCard = perms.can_edit_students
      ? `<div class="card" id="kamAddStudentCard" style="display:none;">
          <div class="card-header">
            <h2 class="card-title">Add Student to ${esc(ctx.class_name)} — Section ${esc(ctx.section_name)}</h2>
            <button type="button" id="closeAddStBtn" class="btn btn-outline btn-sm">Close</button>
          </div>
          <div class="card-body">
            <form id="kamAddStudentForm" class="form-grid-3">
              <div class="form-group"><label>Admission Number / Student ID *</label><input type="text" name="admission_no" required placeholder="e.g. ABC-2026-105"></div>
              <div class="form-group"><label>Actual Admission Date</label><input type="date" name="admission_date" required></div>
              <div class="form-group"><label>Student Name *</label><input type="text" name="student_name" required placeholder="Full name"></div>
              <div class="form-group"><label>Gender</label><select name="gender"><option>Male</option><option>Female</option><option>Other</option></select></div>
              <div class="form-group"><label>Date of Birth</label><input type="date" name="date_of_birth"></div>
              <div class="form-group"><label>Parent Name</label><input type="text" name="parent_name" placeholder="Optional"></div>
              <div class="form-group"><label>Parent Contact</label><input type="text" name="parent_phone" placeholder="Optional"></div>
              <div><button type="submit" class="btn btn-primary btn-sm">Save Student</button></div>
            </form>
          </div>
        </div>`
      : '';

    const excelCard = perms.can_upload_excel
      ? `<div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Student Excel Upload (${esc(ctx.class_name)} — Section ${esc(ctx.section_name)})</h2>
              <span class="small text-muted">Uploaded students are automatically associated with this class &amp; section</span>
            </div>
            <a href="/api/kam/schools/${schoolId}/classes/${classId}/sections/${sectionId}/student-template" class="btn btn-outline btn-sm">Download Excel Template</a>
          </div>
          <div class="card-body">
            <form id="kamSecExcelForm" class="actions-row" enctype="multipart/form-data">
              <input type="file" id="kamSecExcelFile" name="file" accept=".csv,.txt" required style="max-width:340px;">
              <button type="submit" id="kamSecPrevBtn" class="btn btn-primary btn-sm">Upload Excel &amp; Preview</button>
            </form>
            <div id="kamSecPreviewArea" style="margin-top:14px;"></div>
          </div>
        </div>`
      : '';

    root.innerHTML = `
      <div style="margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <div class="small text-muted">
          <a href="#orders" class="fw-600">My Assigned Schools</a> &nbsp;&rsaquo;&nbsp;
          <a href="#orders/school/${schoolId}" class="fw-600">${esc(ctx.school_name)}</a> &nbsp;&rsaquo;&nbsp;
          <a href="#orders/school/${schoolId}/class/${classId}" class="fw-600">${esc(ctx.class_name)}</a> &nbsp;&rsaquo;&nbsp;
          <span class="fw-600" style="color:var(--color-black);">Section ${esc(ctx.section_name)}</span>
        </div>
        <div class="actions-row">
          ${perms.can_edit_students ? '<button type="button" id="openAddStBtn" class="btn btn-primary btn-sm">+ Add Student Manually</button>' : ''}
          <a href="#orders/school/${schoolId}/class/${classId}" class="btn btn-outline btn-sm">&larr; Back to Sections</a>
        </div>
      </div>

      ${addManualCard}
      ${excelCard}

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Students in ${esc(ctx.class_name)} - Section ${esc(ctx.section_name)} (${students.filter((student) => !student.exit_date).length} active)</h2>
          <input type="text" id="kamSecStudentSearch" class="input-inline" placeholder="Search name or admission no...">
        </div>
        <div class="table-wrap">
          ${
            students.length
              ? `<table class="data-table" id="kamSecStudentsTable">
                  <thead>
                    <tr>
                      <th>Admission No</th>
                      <th>Student Name</th>
                      <th>Gender</th>
                      <th>Parent Contact</th>
                      <th>Products</th>
                      <th>Measurement</th>
                      <th>Delivered</th>
                      <th>Enrollment</th>
                      <th>Profile</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${students
                      .map(
                        (st) => `<tr>
                        <td class="fw-600">${esc(st.admission_no)}</td>
                        <td><a href="#orders/school/${schoolId}/student/${st.id}" class="fw-600" style="color:var(--color-black);text-decoration:underline;">${esc(st.student_name)}</a></td>
                        <td>${esc(st.gender || '—')}</td>
                        <td class="small">${esc(st.parent_name ? st.parent_name + ' • ' : '')}${esc(st.parent_phone || '—')}</td>
                        <td class="fw-600">${st.product_count}</td>
                        <td>${st.meas_done} / ${st.product_count}</td>
                        <td>${st.deliv_done} / ${st.product_count}</td>
                        <td>${studentEnrollment(st)}</td>
                        <td><a href="#orders/school/${schoolId}/student/${st.id}" class="btn btn-primary btn-sm">Open Profile &rarr;</a></td>
                      </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>`
              : '<div class="empty-state">No students in this section yet. Add a student manually or upload the Excel template above.</div>'
          }
        </div>
      </div>`;

    document.getElementById('kamSecStudentSearch')?.addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      document.querySelectorAll('#kamSecStudentsTable tbody tr').forEach((tr) => {
        tr.style.display = tr.textContent.toLowerCase().includes(q) ? '' : 'none';
      });
    });

    if (perms.can_edit_students) {
      const card = document.getElementById('kamAddStudentCard');
      document.getElementById('openAddStBtn').addEventListener('click', () => {
        card.style.display = card.style.display === 'none' ? 'block' : 'none';
      });
      document.getElementById('closeAddStBtn').addEventListener('click', () => {
        card.style.display = 'none';
      });
      document.getElementById('kamAddStudentForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api().post(
            `/api/kam/schools/${schoolId}/classes/${classId}/sections/${sectionId}/students`,
            Object.fromEntries(fd.entries())
          );
          toast('Student added to section.');
          renderKamSectionStudents(root, schoolId, classId, sectionId);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    if (perms.can_upload_excel) {
      let lastPreview = null;
      document.getElementById('kamSecExcelForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fileInp = document.getElementById('kamSecExcelFile');
        if (!fileInp.files || !fileInp.files[0]) return;
        const btn = document.getElementById('kamSecPrevBtn');
        const area = document.getElementById('kamSecPreviewArea');
        btn.disabled = true;
        btn.textContent = 'Validating...';

        try {
          const fd = new FormData();
          fd.append('file', fileInp.files[0]);
          const res = await api().postForm(
            `/api/kam/schools/${schoolId}/classes/${classId}/sections/${sectionId}/students/import/preview`,
            fd
          );
          lastPreview = res;
          const sum = res.summary;
          const validRows = res.preview_rows.filter((r) => r.valid);

          area.innerHTML = `
            <div class="stats-grid" style="margin-bottom:12px;">
              <div class="stat-card"><div class="stat-label">Total Rows</div><div class="stat-value">${sum.total_rows}</div></div>
              <div class="stat-card accent-green"><div class="stat-label">Valid Rows</div><div class="stat-value">${sum.valid_rows}</div></div>
              <div class="stat-card accent-yellow"><div class="stat-label">Skipped / Existing</div><div class="stat-value">${sum.skipped_rows} / ${sum.overwrite_conflicts}</div></div>
              <div class="stat-card accent-magenta"><div class="stat-label">Errors</div><div class="stat-value">${sum.error_rows}</div></div>
            </div>
            <div class="table-wrap" style="max-height:260px;overflow-y:auto;border:1px solid var(--color-border);border-radius:6px;margin-bottom:12px;">
              <table class="data-table">
                <thead><tr><th>Row</th><th>Admission No</th><th>Student Name</th><th>Gender</th><th>Parent</th><th>Status</th></tr></thead>
                <tbody>
                  ${res.preview_rows
                    .map(
                      (r) => `<tr>
                      <td>${r.row_number}</td>
                      <td class="fw-600">${esc(r.admission_no)}</td>
                      <td>${esc(r.student_name)}</td>
                      <td>${esc(r.gender)}</td>
                      <td class="small">${esc(r.parent_name || '—')} ${esc(r.parent_phone || '')}</td>
                      <td>${badge(r.action === 'Error' ? 'Open' : r.action === 'Existing Student' ? 'Processing' : 'Completed')}<div class="small text-muted">${esc(r.note)}</div></td>
                    </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
            <div class="actions-row" style="justify-content:space-between;">
              <div>
                ${
                  sum.overwrite_conflicts > 0
                    ? `<label class="checkbox-item fw-600"><input type="checkbox" id="kamConfirmStOverwrite"><span>Confirm overwriting existing student details (${sum.overwrite_conflicts} row(s))</span></label>`
                    : ''
                }
              </div>
              <div class="actions-row">
                ${res.errors.length ? '<button type="button" id="kamSecErrCsvBtn" class="btn btn-outline btn-sm">Download Error CSV</button>' : ''}
                ${validRows.length ? `<button type="button" id="kamSecCommitBtn" class="btn btn-primary btn-sm">Confirm &amp; Import ${validRows.length} Student(s)</button>` : ''}
              </div>
            </div>`;

          document.getElementById('kamSecErrCsvBtn')?.addEventListener('click', () => {
            const lines = ['Row,Admission No,Student Name,Error Reason'];
            for (const err of lastPreview.errors) {
              const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
              lines.push([err.row_number, q(err.admission_no), q(err.student_name), q(err.reason)].join(','));
            }
            const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `student_import_errors_${ctx.class_name}_${ctx.section_name}.csv`;
            a.click();
          });

          document.getElementById('kamSecCommitBtn')?.addEventListener('click', async () => {
            const cBtn = document.getElementById('kamSecCommitBtn');
            const confirm_overwrite = Boolean(document.getElementById('kamConfirmStOverwrite')?.checked);
            cBtn.disabled = true;
            cBtn.textContent = 'Importing...';
            try {
              const out = await api().post(
                `/api/kam/schools/${schoolId}/classes/${classId}/sections/${sectionId}/students/import/commit`,
                { rows: validRows, confirm_overwrite }
              );
              toast(`Import complete: ${out.imported} new, ${out.updated} updated, ${out.skipped} skipped.`);
              renderKamSectionStudents(root, schoolId, classId, sectionId);
            } catch (err) {
              toast(err.message, 'error');
              cBtn.disabled = false;
              cBtn.textContent = `Confirm & Import ${validRows.length} Student(s)`;
            }
          });
        } catch (err) {
          area.innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
        } finally {
          btn.disabled = false;
          btn.textContent = 'Upload Excel & Preview';
        }
      });
    }
  }

  // LEVEL 5: INDIVIDUAL STUDENT PROFILE -> ADD MULTIPLE PRODUCTS + INDEPENDENT TRACKING
  async function renderKamStudentProfile(root, schoolId, studentId) {
    const { esc, badge, fmtDate, toast } = app();
    const data = await api().get(`/api/kam/schools/${schoolId}/students/${studentId}`);
    const st = data.student;
    const sum = data.summary;
    const products = data.products || [];
    const catalog = data.catalog_products || [];
    const perms = data.permissions;
    const defaultExp = new Date(Date.now() + Number(data.default_expected_delivery_days || 14) * 86400000)
      .toISOString()
      .slice(0, 10);
    const DELIV_OPTS = ['Pending', 'Processing', 'Dispatched', 'Delivered'];

    const canSaveTracking =
      perms.can_update_measurement_status ||
      perms.can_update_measurement_date ||
      perms.can_update_product_status ||
      perms.can_update_delivery_date;
    const showActions = canSaveTracking || perms.can_edit_products || perms.can_delete_products;

    const canAddProduct = perms.can_add_products && !st.exit_date;
    const addProductCard = canAddProduct
      ? `<div class="card" id="stAddProdCard" style="display:none;">
          <div class="card-header">
            <h2 class="card-title">Add Product for ${esc(st.student_name)}</h2>
            <button type="button" id="closeStAddProd" class="btn btn-outline btn-sm">Close</button>
          </div>
          <div class="card-body">
            <form id="stAddProdForm" class="form-grid-3">
              <div class="form-group">
                <label>Product Name * <span class="small text-muted">(select or type new)</span></label>
                <input type="text" id="stProdName" name="product_name" list="stCatalogList" required placeholder="e.g. School Shirt, Sports Uniform">
                <datalist id="stCatalogList">${catalog.map((p) => `<option value="${esc(p.product_name)}">`).join('')}</datalist>
              </div>
              <div class="form-group">
                <label>Product Quantity *</label>
                <input type="number" name="quantity" min="1" max="50" value="1" required>
              </div>
              <div class="form-group">
                <label>Measurement Status (Yes / No)</label>
                <select name="measurement_status">
                  <option value="No">No (Not completed)</option>
                  <option value="Yes">Yes (Completed)</option>
                </select>
              </div>
              <div class="form-group">
                <label>Measurement Date</label>
                <input type="date" name="measurement_date">
              </div>
              <div class="form-group">
                <label>Product Status</label>
                <select name="product_status">
                  ${DELIV_OPTS.map((o) => `<option value="${o}">${o}</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label>Expected Delivery Date</label>
                <input type="date" name="expected_delivery_date" value="${defaultExp}">
              </div>
              <div class="form-group">
                <label>Actual Delivery Date (if Delivered)</label>
                <input type="date" name="actual_delivery_date">
              </div>
              <div class="form-group" style="display:flex;align-items:flex-end;">
                <button type="submit" id="stAddProdSubmit" class="btn btn-primary">Add Product</button>
              </div>
            </form>
          </div>
        </div>`
      : '';

    root.innerHTML = `
      <div style="margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <div class="small text-muted">
          <a href="#orders" class="fw-600">My Assigned Schools</a> &nbsp;&rsaquo;&nbsp;
          <a href="#orders/school/${schoolId}" class="fw-600">${esc(st.school_name)}</a> &nbsp;&rsaquo;&nbsp;
          <a href="#orders/school/${schoolId}/class/${st.class_id}" class="fw-600">${esc(st.class_name)}</a> &nbsp;&rsaquo;&nbsp;
          <a href="#orders/school/${schoolId}/class/${st.class_id}/section/${st.section_id}" class="fw-600">Section ${esc(st.section_name)}</a> &nbsp;&rsaquo;&nbsp;
          <span class="fw-600" style="color:var(--color-black);">${esc(st.student_name)}</span>
        </div>
        <div class="actions-row">
          ${canAddProduct ? '<button type="button" id="openStAddProd" class="btn btn-primary btn-sm">+ Add Product</button>' : ''}
          ${perms.can_edit_students && !st.exit_date ? `<button type="button" class="btn btn-outline btn-sm" data-withdraw-student="${st.id}" data-student-name="${esc(st.student_name)}">Record withdrawal</button>` : ''}
          <a href="#orders/school/${schoolId}/class/${st.class_id}/section/${st.section_id}" class="btn btn-outline btn-sm">&larr; Back to Section</a>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">${esc(st.student_name)}</h2>
            <span class="small text-muted">Admission No: ${esc(st.admission_no)}</span>
          </div>
          <span class="badge badge-green">${esc(st.class_name)} — Section ${esc(st.section_name)}</span>
        </div>
        <div class="card-body">
          <div class="info-grid">
            <div><div class="info-item-label">School</div><div class="info-item-value">${esc(st.school_name)}</div></div>
            <div><div class="info-item-label">Class &amp; Section</div><div class="info-item-value">${esc(st.class_name)} - ${esc(st.section_name)}</div></div>
            <div><div class="info-item-label">Parent / Contact</div><div class="info-item-value">${esc(st.parent_name || '—')} ${st.parent_phone ? '(' + esc(st.parent_phone) + ')' : ''}</div></div>
            <div><div class="info-item-label">Enrollment</div><div class="info-item-value">${studentEnrollment(st)}</div></div>
            <div><div class="info-item-label">Total Products</div><div class="info-item-value">${sum.total_products}</div></div>
            <div><div class="info-item-label">Measurement Summary</div><div class="info-item-value" style="color:var(--color-green-dark);">${sum.measurements_completed} Done / ${sum.measurements_pending} Pending</div></div>
            <div><div class="info-item-label">Delivery Summary</div><div class="info-item-value" style="color:var(--color-green-dark);">${sum.products_delivered} Delivered / ${sum.products_pending} Pending</div></div>
          </div>
        </div>
      </div>

      ${addProductCard}

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Purchased Products — Independent Measurement &amp; Delivery (${products.length})</h2>
            <span class="small text-muted">Every product tracks measurement, delivery, and issue eligibility independently</span>
          </div>
          ${perms.can_add_products ? '<button type="button" id="openStAddProd2" class="btn btn-primary btn-sm">+ Add Product</button>' : ''}
        </div>
        <div class="table-wrap">
          ${
            products.length
              ? `<table class="data-table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>Measurement (Yes/No)</th>
                      <th>Measurement Date</th>
                      <th>Delivery Status</th>
                      <th>Expected / Actual Delivery</th>
                      <th>Issue Access</th>
                      ${showActions ? '<th>Actions</th>' : ''}
                    </tr>
                  </thead>
                  <tbody>
                    ${products
                      .map((p) => {
                        const isMeasYes = p.measurement_status === 'Completed';
                        const isDelivered = p.delivery_status === 'Delivered';
                        const opts = DELIV_OPTS.includes(p.delivery_status) ? DELIV_OPTS : [...DELIV_OPTS, p.delivery_status];
                        return `<tr data-item-id="${p.order_item_id}" data-prod-name="${esc(p.product_name)}" data-qty="${p.quantity}">
                          <td class="fw-600">${esc(p.product_name)} <span class="small text-muted">&times; ${p.quantity}</span></td>
                          <td>
                            ${
                              perms.can_update_measurement_status
                                ? `<select class="input-inline stMeasSel">
                                    <option value="Completed" ${isMeasYes ? 'selected' : ''}>Yes</option>
                                    <option value="Pending" ${!isMeasYes ? 'selected' : ''}>No</option>
                                  </select>`
                                : badge(isMeasYes ? 'Completed' : 'Pending').replace('Completed', 'Yes').replace('Pending', 'No')
                            }
                          </td>
                          <td>
                            ${
                              perms.can_update_measurement_date
                                ? `<input type="date" class="input-inline stMeasDate" value="${esc(p.measurement_date || '')}">`
                                : esc(fmtDate(p.measurement_date, 'Not completed'))
                            }
                          </td>
                          <td>
                            ${
                              perms.can_update_product_status
                                ? `<select class="input-inline stDelivSel">
                                    ${opts.map((o) => `<option value="${o}" ${p.delivery_status === o ? 'selected' : ''}>${o}</option>`).join('')}
                                  </select>`
                                : badge(p.delivery_status)
                            }
                          </td>
                          <td>
                            ${
                              perms.can_update_delivery_date
                                ? `<input type="date" class="input-inline stDelivDate" value="${esc(p.actual_delivery_date || '')}" title="Actual Delivery Date">`
                                : esc(fmtDate(p.actual_delivery_date, 'Not delivered'))
                            }
                            <div class="small text-muted">Exp: ${fmtDate(p.expected_delivery_date)}</div>
                          </td>
                          <td>
                            ${
                              Number(p.alteration_eligible) === 1
                                ? `<a href="#issues?order_item_id=${p.order_item_id}" class="btn btn-magenta btn-sm">Raise / View Issue</a>`
                                : p.issue_count > 0 ? '<a href="#issues">View issues</a>' : badge(isDelivered && p.actual_delivery_date ? 'Window closed' : 'Not available')
                            }
                          </td>
                          ${
                            showActions
                              ? `<td class="actions-row">
                                  ${canSaveTracking ? '<button type="button" class="btn btn-primary btn-sm stSaveBtn">Save</button>' : ''}
                                  ${perms.can_edit_products ? '<button type="button" class="btn btn-outline btn-sm stEditBtn">Edit</button>' : ''}
                                  ${perms.can_delete_products ? '<button type="button" class="btn btn-outline btn-sm stCancelBtn">Cancel</button>' : ''}
                                </td>`
                              : ''
                          }
                        </tr>`;
                      })
                      .join('')}
                  </tbody>
                </table>`
              : '<div class="empty-state">No products added for this student yet. Click "+ Add Product" above to add School Shirt, Pant, Blazer, Tie, etc.</div>'
          }
        </div>
      </div>`;

    bindWithdrawal(root, schoolId, () => renderKamStudentProfile(root, schoolId, studentId));

    if (canAddProduct) {
      const card = document.getElementById('stAddProdCard');
      const toggle = () => {
        card.style.display = card.style.display === 'none' ? 'block' : 'none';
        if (card.style.display === 'block') document.getElementById('stProdName').focus();
      };
      document.getElementById('openStAddProd')?.addEventListener('click', toggle);
      document.getElementById('openStAddProd2')?.addEventListener('click', toggle);
      document.getElementById('closeStAddProd')?.addEventListener('click', () => (card.style.display = 'none'));

      document.getElementById('stAddProdForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('stAddProdSubmit');
        btn.disabled = true;
        btn.textContent = 'Adding...';
        try {
          const out = await api().post(
            `/api/kam/schools/${schoolId}/students/${studentId}/products`,
            Object.fromEntries(new FormData(e.target).entries())
          );
          toast(`Added "${out.product_name}" to ${st.student_name}.`);
          renderKamStudentProfile(root, schoolId, studentId);
        } catch (err) {
          toast(err.message, 'error');
          btn.disabled = false;
          btn.textContent = 'Add Product';
        }
      });
    }

    root.querySelectorAll('.stSaveBtn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const tr = btn.closest('tr');
        const id = tr.dataset.itemId;
        btn.disabled = true;
        btn.textContent = 'Saving...';
        try {
          if (perms.can_update_measurement_status || perms.can_update_measurement_date) {
            const payload = {};
            if (perms.can_update_measurement_status) payload.status = tr.querySelector('.stMeasSel').value;
            if (perms.can_update_measurement_date) payload.measurement_date = tr.querySelector('.stMeasDate').value || null;
            await api().put(`/api/measurements/${id}`, payload);
          }
          if (perms.can_update_product_status || perms.can_update_delivery_date) {
            const payload = {};
            if (perms.can_update_product_status) payload.status = tr.querySelector('.stDelivSel').value;
            if (perms.can_update_delivery_date) payload.actual_delivery_date = tr.querySelector('.stDelivDate').value || null;
            await api().put(`/api/deliveries/${id}`, payload);
          }
          toast('Product measurement & delivery saved.');
          renderKamStudentProfile(root, schoolId, studentId);
        } catch (err) {
          toast(err.message, 'error');
          btn.disabled = false;
          btn.textContent = 'Save';
        }
      });
    });

    root.querySelectorAll('.stEditBtn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const tr = btn.closest('tr');
        const newName = prompt('Product Name:', tr.dataset.prodName);
        if (newName === null || !newName.trim()) return;
        const newQtyStr = prompt('Product Quantity (1-50):', tr.dataset.qty);
        if (newQtyStr === null) return;
        const newQty = Number(newQtyStr);
        if (!Number.isInteger(newQty) || newQty < 1 || newQty > 50) {
          toast('Quantity must be 1–50.', 'error');
          return;
        }
        try {
          await api().put(`/api/kam/schools/${schoolId}/order-items/${tr.dataset.itemId}`, {
            product_name: newName.trim(),
            quantity: newQty,
          });
          toast('Product updated.');
          renderKamStudentProfile(root, schoolId, studentId);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    root.querySelectorAll('.stCancelBtn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const tr = btn.closest('tr');
        if (!confirm(`Cancel/remove "${tr.dataset.prodName}"? Items with delivery or issue history are safely archived.`)) return;
        try {
          const out = await api().del(`/api/kam/schools/${schoolId}/order-items/${tr.dataset.itemId}`);
          toast(out.message);
          renderKamStudentProfile(root, schoolId, studentId);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  }

  async function renderKamIssues(root, params = new URLSearchParams()) {
    const { esc, badge, fmtDate, todayIso, toast } = app();
    const preItem = params.get('order_item_id') || '';
    const [{ issues }, eligRes] = await Promise.all([api().get('/api/issues'), api().get('/api/issues/eligible-items')]);
    const eligibleItems = eligRes.items || [];

    const raiseBox = eligibleItems.length
      ? `<div class="card">
          <div class="card-header">
            <h2 class="card-title">Report Issue on Delivered Product</h2>
            <span class="badge badge-green">Within 10 days of delivery</span>
          </div>
          <div class="card-body">
            <form id="kamRaiseIssueForm" enctype="multipart/form-data">
              <div class="form-grid">
                <div class="form-group form-span-2">
                  <label>Delivered Student Product *</label>
                  <select name="order_item_id" required>
                    <option value="">-- Select Delivered Product --</option>
                    ${eligibleItems
                      .map(
                        (it) =>
                          `<option value="${it.order_item_id}" ${String(preItem) === String(it.order_item_id) ? 'selected' : ''}>${esc(it.school_name)} | ${esc(it.student_name)} (${esc(it.class_name)}-${esc(it.section_name)}) — ${esc(it.product_name)} [Report by ${fmtDate(it.alteration_deadline)}]</option>`
                      )
                      .join('')}
                  </select>
                </div>
                <div class="form-group">
                  <label>Issue Category *</label>
                  <select name="category" required>
                    <option value="">-- Select Category --</option>
                    ${ISSUE_CATS.map((c) => `<option>${c}</option>`).join('')}
                  </select>
                </div>
                <div class="form-group form-span-2"><label>Issue Description *</label><textarea name="description" rows="2" required placeholder="Describe the issue..."></textarea></div>
              </div>
              <div style="margin-top:12px;"><button type="submit" class="btn btn-magenta btn-sm">Submit Issue</button></div>
            </form>
          </div>
        </div>`
      : '';

    const tableHtml = issues.length
      ? `<table class="data-table">
          <thead>
            <tr>
              <th>School</th>
              <th>Class / Student</th>
              <th>Product</th>
              <th>Issue Details</th>
              <th>Issue Status</th>
            </tr>
          </thead>
          <tbody>
            ${issues
              .map(
                (iss) => `<tr>
                <td class="fw-600">${esc(iss.school_name)}</td>
                <td>
                  <div>${esc(iss.class_name)} - ${esc(iss.section_name)}</div>
                  <div class="small text-muted">${esc(iss.student_name)}</div>
                </td>
                <td class="fw-600">${esc(iss.product_name)}</td>
                <td>
                  <div class="fw-600">${esc(iss.category)} <span class="small text-muted">(${esc(iss.issue_code)} &bull; ${fmtDate(iss.reported_date)})</span> ${alterationGoodBadge(iss)}</div>
                  <div>${alterationResolution(iss)}</div>
                  <div class="small">${esc(iss.description)}</div>
                  ${iss.resolution_remarks ? `<div class="small text-muted" style="margin-top:3px;"><strong>Update:</strong> ${esc(iss.resolution_remarks)}</div>` : ''}
                </td>
                <td>
                  ${
                    iss.can_update_status
                      ? `<form class="actions-row kamIssueStatusForm" data-id="${iss.id}">
                          <select name="status" class="input-inline">${ISSUE_STATUSES.map((st) => `<option ${iss.status === st ? 'selected' : ''}>${st}</option>`).join('')}</select>
                          <button type="submit" class="btn btn-primary btn-sm">Update</button>
                        </form>`
                      : badge(iss.status)
                  }
                </td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>`
      : '<div class="empty-state">No product issues available for your assigned schools (or View Issues permission is not granted).</div>';

    root.innerHTML = `
      ${raiseBox}
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Assigned School Product Issues (${issues.length})</h2>
        </div>
        <div class="table-wrap">${tableHtml}</div>
      </div>`;

    document.getElementById('kamRaiseIssueForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api().postForm('/api/issues', new FormData(e.target));
        toast(res.reported_good ? `Good · issue ${res.issue_code} reported within 4 days.` : `Issue ${res.issue_code} reported.`);
        renderKamIssues(root);
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    root.querySelectorAll('.kamIssueStatusForm').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const status = new FormData(form).get('status');
        try {
          await api().put(`/api/issues/${form.dataset.id}`, { status });
          toast('Issue status updated.');
          renderKamIssues(root);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  }

  return {
    renderDashboard,
    renderSchools,
    renderSchoolAdd,
    renderSchoolDetail,
    renderKams,
    renderProducts,
    renderOrders,
    renderMeasurements,
    renderDeliveries,
    renderIssues,
    renderReports,
    renderKamDashboard,
    renderKamOrders,
    renderKamClasses,
    renderKamSections,
    renderKamSectionStudents,
    renderKamStudentProfile,
    renderKamIssues,
  };
})();
