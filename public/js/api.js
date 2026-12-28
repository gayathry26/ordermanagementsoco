'use strict';

window.SoCoAPI = (() => {
  let csrfToken = '';

  function setCsrfToken(token) {
    csrfToken = token || '';
  }

  async function request(method, path, body = null, isFormData = false) {
    const headers = {};
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && csrfToken) {
      headers['X-CSRF-Token'] = csrfToken;
    }

    const opts = {
      method,
      credentials: 'same-origin',
      headers,
    };

    if (body !== null) {
      if (isFormData) {
        opts.body = body;
      } else {
        headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(body);
      }
    }

    const res = await fetch(path, opts);
    if (res.status === 401) {
      window.location.href = '/';
      throw new Error('Session expired. Please sign in again.');
    }

    const data = await res.json().catch(() => ({ ok: false, error: 'Invalid server response.' }));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  return {
    setCsrfToken,
    get: (path) => request('GET', path),
    post: (path, body) => request('POST', path, body, false),
    postForm: (path, formData) => request('POST', path, formData, true),
    put: (path, body) => request('PUT', path, body, false),
    del: (path) => request('DELETE', path),
  };
})();
