'use strict';

window.SoCoApp = (() => {
  let currentUser = null;

  const ICONS = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    school: '<path d="M3 10l9-6 9 6"/><path d="M5 10v9h14v-9"/><path d="M10 19v-5h4v5"/>',
    plus: '<circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/>',
    users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    box: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>',
    list: '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>',
    ruler: '<path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.4 2.4 0 0 1 0-3.4l2.6-2.6a2.4 2.4 0 0 1 3.4 0Z"/><path d="m14.5 12.5 2-2"/><path d="m11.5 9.5 2-2"/><path d="m8.5 6.5 2-2"/>',
    truck: '<rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>',
    alert: '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    report: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
  };

  function navSvg(name) {
    return `<svg class="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ICONS.grid}</svg>`;
  }

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function badge(status) {
    let cls = 'badge-neutral';
    if (['Completed', 'Delivered', 'Resolved', 'Closed', 'Active', 'Available'].includes(status)) cls = 'badge-green';
    else if (['Processing', 'Ready for Dispatch', 'Dispatched', 'Under Review', 'In Progress'].includes(status)) cls = 'badge-yellow';
    else if (status === 'Open') cls = 'badge-magenta';
    return `<span class="badge ${cls}">${esc(status)}</span>`;
  }

  function fmtDate(val, fallback = '—') {
    if (!val || val === '0000-00-00') return fallback;
    const d = new Date(val.includes('T') || val.includes(' ') ? val : `${val}T00:00:00`);
    if (Number.isNaN(d.getTime())) return String(val);
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function todayIso() {
    return new Date().toISOString().slice(0, 10);
  }

  function genPassword(len = 10) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#';
    let out = '';
    for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  function toast(message, type = 'success') {
    const area = document.getElementById('toastArea');
    if (!area) return;
    const el = document.createElement('div');
    el.className = `alert alert-${type}`;
    el.innerHTML = `<span>${esc(message)}</span><button type="button" class="alert-close" aria-label="Dismiss">&times;</button>`;
    el.querySelector('.alert-close').addEventListener('click', () => el.remove());
    area.prepend(el);
    setTimeout(() => el.remove(), 5000);
  }

  const schoolWorkflowNav = [
    { key: 'roster', label: 'Roster & Admissions', icon: 'users' },
    { key: 'top-ups', label: 'Top-up Orders', icon: 'box' },
  ];

  function getNavForRole(role) {
    if (role === 'coordinator') {
      return [
        { key: 'dashboard', label: 'Dashboard', icon: 'grid' },
        ...schoolWorkflowNav,
        { key: 'measurements', label: 'Measurements', icon: 'ruler' },
        { key: 'deliveries', label: 'Deliveries', icon: 'truck' },
        { key: 'issues', label: 'Alterations', icon: 'alert' },
      ];
    }
    if (role === 'admin') {
      return [
        { key: 'dashboard', label: 'Dashboard', icon: 'grid' },
        { key: 'schools', label: 'Schools', icon: 'school' },
        { key: 'school-add', label: 'Add New School', icon: 'plus' },
        { key: 'kams', label: 'KAM Management', icon: 'users' },
        { key: 'products', label: 'Products', icon: 'box' },
        { key: 'orders', label: 'Orders', icon: 'list' },
        ...schoolWorkflowNav,
        { key: 'measurements', label: 'Measurements', icon: 'ruler' },
        { key: 'deliveries', label: 'Deliveries', icon: 'truck' },
        { key: 'issues', label: 'Issues', icon: 'alert' },
        { key: 'reports', label: 'Reports', icon: 'report' },
      ];
    }
    if (role === 'kam') {
      return [
        { key: 'dashboard', label: 'Dashboard', icon: 'grid' },
        { key: 'orders', label: 'Orders', icon: 'list' },
        ...schoolWorkflowNav,
        { key: 'issues', label: 'Issues', icon: 'alert' },
      ];
    }
    return [
      { key: 'dashboard', label: 'Dashboard', icon: 'grid' },
      { key: 'orders', label: 'School Orders', icon: 'list' },
      ...schoolWorkflowNav,
      { key: 'measurements', label: 'Measurements', icon: 'ruler' },
      { key: 'deliveries', label: 'Deliveries', icon: 'truck' },
      { key: 'issues', label: 'Issues', icon: 'alert' },
      { key: 'reports', label: 'Reports', icon: 'report' },
    ];
  }

  function renderSidebar(activeKey) {
    const nav = document.getElementById('sidebarNav');
    const items = getNavForRole(currentUser.role);
    nav.innerHTML = items
      .map(
        (it) => `<a href="#${it.key}" class="nav-item ${activeKey === it.key ? 'active' : ''}">
          ${navSvg(it.icon)}<span>${esc(it.label)}</span>
        </a>`
      )
      .join('');
  }

  function setHeading(title) {
    document.getElementById('pageHeading').textContent = title;
    document.title = `${title} — SoCo Portal`;
  }

  async function navigate() {
    const rawHash = (window.location.hash || '#dashboard').slice(1);
    const [routePath, queryStr] = rawHash.split('?');
    const params = new URLSearchParams(queryStr || '');
    const root = document.getElementById('viewRoot');
    root.innerHTML = '<div class="empty-state">Loading...</div>';

    // Close mobile drawer on route change
    document.getElementById('sidebar')?.classList.remove('open');
    document.getElementById('sidebarOverlay')?.classList.remove('open');

    try {
      const V = window.SoCoViews;

      if (routePath === 'roster' || routePath === 'top-ups') {
        const workflows = window.SoCoSchoolWorkflows;
        renderSidebar(routePath);
        setHeading(routePath === 'roster' ? 'Roster & Admissions' : 'Top-up Orders');
        if (routePath === 'roster') await workflows.renderRoster(root, currentUser, params);
        else await workflows.renderTopUps(root, params);
        return;
      }

      // Strict KAM portal: ONLY Dashboard, Orders (School -> Classes -> Sections -> Students -> Student Profile), and Issues
      if (currentUser.role === 'kam') {
        let km;
        if ((km = routePath.match(/^orders\/school\/(\d+)\/student\/(\d+)$/))) {
          renderSidebar('orders');
          setHeading('Student Profile & Products');
          await V.renderKamStudentProfile(root, Number(km[1]), Number(km[2]));
        } else if ((km = routePath.match(/^orders\/school\/(\d+)\/class\/(\d+)\/section\/(\d+)$/))) {
          renderSidebar('orders');
          setHeading('Section Students');
          await V.renderKamSectionStudents(root, Number(km[1]), Number(km[2]), Number(km[3]));
        } else if ((km = routePath.match(/^orders\/school\/(\d+)\/class\/(\d+)$/))) {
          renderSidebar('orders');
          setHeading('Section Management');
          await V.renderKamSections(root, Number(km[1]), Number(km[2]));
        } else if ((km = routePath.match(/^orders\/school\/(\d+)$/))) {
          renderSidebar('orders');
          setHeading('Class Management');
          await V.renderKamClasses(root, Number(km[1]));
        } else if (routePath === 'orders') {
          renderSidebar('orders');
          setHeading('Orders — My Assigned Schools');
          await V.renderKamOrders(root);
        } else if (routePath === 'issues') {
          renderSidebar('issues');
          setHeading('Issues');
          await V.renderKamIssues(root, params);
        } else {
          if (routePath !== 'dashboard' && routePath !== '') {
            window.location.hash = '#dashboard';
          }
          renderSidebar('dashboard');
          setHeading('KAM Dashboard');
          await V.renderKamDashboard(root);
        }
        return;
      }

      if (routePath === 'schools' && currentUser.role === 'admin') {
        renderSidebar('schools');
        setHeading('Existing Schools');
        await V.renderSchools(root, currentUser);
      } else if (routePath === 'school-add' && currentUser.role === 'admin') {
        renderSidebar('school-add');
        setHeading('Add New School');
        await V.renderSchoolAdd(root);
      } else if (routePath.startsWith('school/') && currentUser.role === 'admin') {
        const sid = Number(routePath.split('/')[1]);
        renderSidebar('schools');
        setHeading('School Management');
        await V.renderSchoolDetail(root, currentUser, sid);
      } else if (routePath === 'kams' && currentUser.role === 'admin') {
        renderSidebar('kams');
        setHeading('Key Account Managers (KAM)');
        await V.renderKams(root);
      } else if (routePath === 'products' && currentUser.role === 'admin') {
        renderSidebar('products');
        setHeading('Products Management');
        await V.renderProducts(root);
      } else if (routePath === 'orders') {
        renderSidebar('orders');
        setHeading('School Order Management');
        await V.renderOrders(root, currentUser, params);
      } else if (routePath === 'measurements') {
        renderSidebar('measurements');
        setHeading('Student Measurements');
        await V.renderMeasurements(root, currentUser);
      } else if (routePath === 'deliveries') {
        renderSidebar('deliveries');
        setHeading('Product Delivery Management');
        await V.renderDeliveries(root, currentUser);
      } else if (routePath === 'issues') {
        renderSidebar('issues');
        setHeading('Post-Delivery Issue Management');
        await V.renderIssues(root, currentUser, params);
      } else if (routePath === 'reports' && ['admin', 'principal'].includes(currentUser.role)) {
        renderSidebar('reports');
        setHeading('Downloadable Reports');
        await V.renderReports(root, currentUser);
      } else {
        renderSidebar('dashboard');
        setHeading(`${currentUser.role_name} Dashboard`);
        await V.renderDashboard(root, currentUser);
      }
    } catch (err) {
      root.innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
    }
  }

  async function init() {
    try {
      const me = await window.SoCoAPI.get('/api/auth/me');
      currentUser = me.user;
      window.SoCoAPI.setCsrfToken(me.csrfToken);
    } catch {
      window.location.href = '/';
      return;
    }

    document.getElementById('userName').textContent = currentUser.full_name;
    document.getElementById('userRole').textContent = currentUser.role_name;
    document.getElementById('userAvatar').textContent = (currentUser.full_name || 'S')[0].toUpperCase();
    document.getElementById('sidebarRoleLabel').textContent = currentUser.role_name;
    document.getElementById('topbarSub').textContent = currentUser.school_name || '';

    // Mobile sidebar controls
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebarOverlay');
    document.getElementById('menuToggle').addEventListener('click', () => {
      sidebar.classList.toggle('open');
      overlay.classList.toggle('open');
    });
    overlay.addEventListener('click', () => {
      sidebar.classList.remove('open');
      overlay.classList.remove('open');
    });

    // Logout
    document.getElementById('logoutBtn').addEventListener('click', async () => {
      try {
        await window.SoCoAPI.post('/api/auth/logout', {});
      } catch {
        // ignore
      }
      window.location.href = '/';
    });

    window.addEventListener('hashchange', navigate);
    await navigate();
  }

  document.addEventListener('DOMContentLoaded', init);

  return { esc, badge, fmtDate, todayIso, genPassword, toast, navigate };
})();
