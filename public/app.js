const app = document.getElementById('app');
let currentUser = null;
let currentPage = 'dashboard';
let alertStatusFilter = 'pending';
let alertFilterMonth = '';
let alertFilterYear = '';
let alertLevelFilter = '';
let showInspectionHistory = false;
let inspectionStatusFilter = 'active';
let showTaskHistory = false;
let simulationTimer = null;
let alertBadgeTimer = null;
let alertAudioContext = null;
let recoveryToastTimer = null;
let lastRecoveryNotifiedEmail = '';
let simulationActive = false;
let simulationAccelerated = false;
let simulationTickInFlight = false;
let simulationStatusTimer = null;
let simulationStatusInFlight = false;
let lastSimulationEvent = '';
let alertSoundEnabled = true;
let consumptionRefreshTimer = null;
let consumptionUnitId = null;
let consumptionSelectedMonth = '';
let consumptionSelectedUnitIds = [];
let dashboardAlertMonth = '';
let consumptionUnit = 'm3';
try { consumptionUnit = window.localStorage.getItem('aqualyse-consumption-unit') === 'L' ? 'L' : 'm3'; } catch (_) {}
const THEME_STORAGE_KEY = 'gestao-agua-theme';
let currentTheme = 'light';
try {
  currentTheme = window.localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
} catch (_) {}

function applyTheme(theme, persist = false) {
  currentTheme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = currentTheme;
  const themeColor = document.querySelector('meta[name="theme-color"]');
  if (themeColor) themeColor.setAttribute('content', currentTheme === 'dark' ? '#0d1b26' : '#1684b4');
  if (persist) {
    try { window.localStorage.setItem(THEME_STORAGE_KEY, currentTheme); } catch (_) {}
  }
}

applyTheme(currentTheme);

function localDateInputValue(date = new Date()) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
}

function canManageCases() {
  return Boolean(currentUser && ['Admin_Empresa', 'Gestor'].includes(currentUser.perfil));
}

function profileLabel(profile) {
  return profile === 'Admin_Empresa' ? 'Administrador' : String(profile || '');
}

function maskEmail(email) {
  const [localPart, domain] = String(email || '').split('@');
  if (!domain) return '••••••';
  const ending = localPart.length > 2 ? localPart.slice(-1) : '';
  return `${localPart.slice(0, 1)}•••${ending}@${domain}`;
}

function applyPasswordVisibility(root) {
  root.querySelectorAll('input[type="password"]:not([data-visibility-control])').forEach((input) => {
    input.dataset.visibilityControl = 'true';
    const wrapper = document.createElement('span');
    wrapper.className = 'password-input-wrap';
    input.parentNode.insertBefore(wrapper, input);
    wrapper.appendChild(input);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'password-visibility-toggle';
    toggle.textContent = 'Mostrar';
    toggle.setAttribute('aria-label', 'Mostrar senha');
    toggle.setAttribute('aria-pressed', 'false');
    toggle.addEventListener('click', (event) => {
      event.preventDefault();
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      toggle.textContent = show ? 'Ocultar' : 'Mostrar';
      toggle.setAttribute('aria-label', `${show ? 'Ocultar' : 'Mostrar'} senha`);
      toggle.setAttribute('aria-pressed', String(show));
      input.focus();
    });
    wrapper.appendChild(toggle);
  });
}

function formatNumber(value, maximumFractionDigits = 3) {
  return new Intl.NumberFormat('pt-BR', { maximumFractionDigits }).format(Number(value || 0));
}

function formatConsumption(value, digits = 3) {
  const converted = Number(value || 0) * (consumptionUnit === 'L' ? 1000 : 1);
  return `${formatNumber(converted, digits)} ${consumptionUnit === 'L' ? 'L' : 'm³'}`;
}

function formatDate(value) {
  if (!value) return '—';
  const normalized = String(value).replace(' ', 'T');
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return escapeHtml(value);
  return date.toLocaleString('pt-BR');
}

function formatDateOnly(value) {
  if (!value) return '—';
  const raw = String(value).trim();
  const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (dateOnly) return `${dateOnly[3]}/${dateOnly[2]}/${dateOnly[1]}`;
  const date = new Date(raw.replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return escapeHtml(value);
  return date.toLocaleDateString('pt-BR');
}

function formatDateTimeDisplay(value) {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return escapeHtml(value);
  return `<span class="date-time-display"><span>${escapeHtml(date.toLocaleDateString('pt-BR'))}</span><span class="date-time-separator" aria-hidden="true"></span><time>${escapeHtml(date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }))}</time></span>`;
}

async function api(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    });
  } catch (cause) {
    const error = new Error('Não foi possível conectar à API da Aqualyse. Inicie o projeto com npm.cmd start e abra http://localhost:3000.');
    error.cause = cause;
    throw error;
  }
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('A resposta não veio do servidor da Aqualyse. Abra http://localhost:3000; não use o Live Server nem o arquivo index.html diretamente.');
  }
  let data = {};
  try { data = await response.json(); } catch (_) {}
  if (!response.ok) {
    const error = new Error(data.erro || 'Não foi possível concluir a solicitação.');
    error.status = response.status;
    throw error;
  }
  return data;
}

function isValidRecoveryEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function clearRecoveryToast() {
  if (recoveryToastTimer) { window.clearTimeout(recoveryToastTimer); recoveryToastTimer = null; }
  document.querySelector('.recovery-toast')?.remove();
}

function showRecoveryToast(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!isValidRecoveryEmail(normalized) || normalized === lastRecoveryNotifiedEmail) return;
  lastRecoveryNotifiedEmail = normalized;
  clearRecoveryToast();
  const domain = normalized.split('@').at(-1);
  const toast = document.createElement('div');
  toast.className = 'recovery-toast';
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  toast.textContent = `Código para redefinir a senha enviado para ***@${domain}. Este envio é demonstrativo; nenhum e-mail real foi enviado.`;
  document.body.appendChild(toast);
  recoveryToastTimer = window.setTimeout(() => {
    toast.classList.add('is-hiding');
    window.setTimeout(() => toast.remove(), 350);
    recoveryToastTimer = null;
  }, 5000);
}

function authIntroMarkup() {
  return `<section class="auth-intro">
    <img class="brand-mark logo logo-start" src="/logo-aqualyse-transparent-20261117.png" alt="Aqualyse">
    <p class="eyebrow">MONITORAMENTO E CONTROLE</p>
    <h1>Aqualyse</h1>
    <p>Acompanhe o consumo das unidades, organize os hidrômetros e visualize leituras simuladas em um só lugar.</p>
    <div class="intro-note"><span class="dot"></span> Protótipo acadêmico com dados no MySQL</div>
  </section>`;
}

function showLogin(message = '', options = {}) {
  currentUser = null;
  clearRecoveryToast();
  const noticeClass = options.type === 'success' ? 'success-notice' : 'error-notice';
  app.innerHTML = `
    <main class="auth-layout">
      ${authIntroMarkup()}
      <section class="auth-card">
        <p class="eyebrow">BEM-VINDO</p>
        <h2>Entrar na plataforma</h2>
        <p class="muted">Use seu e-mail de usuário e sua senha.</p>
        ${message ? `<div class="notice ${noticeClass}" role="status">${escapeHtml(message)}</div>` : ''}
        <form id="login-form" class="form-stack">
          <label>E-mail
            <input name="email" type="email" autocomplete="username" placeholder="voce@empresa.com" value="${escapeHtml(options.email || '')}" required>
          </label>
          <label>Senha
            <input name="senha" type="password" autocomplete="current-password" placeholder="Sua senha" required>
          </label>
          <button id="forgot-password" class="text-button auth-forgot-password" type="button">Esqueceu a senha?</button>
          <button class="button primary full-width" type="submit">Entrar</button>
        </form>
        <div class="auth-footer"><span>Não tem uma conta?</span><button id="open-setup" class="text-button" type="button">Criar conta</button></div>
        <p class="tiny-note">Ao criar uma conta, você cadastra sua empresa e se torna o primeiro administrador. Depois, poderá adicionar os demais usuários.</p>
      </section>
    </main>`;

  applyPasswordVisibility(app);
  markRequiredFields(app);
  document.getElementById('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    button.textContent = 'Entrando...';
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: form.get('email'), senha: form.get('senha') })
      });
      currentUser = data.usuario;
      renderApp();
    } catch (error) {
      showLogin(error.message);
    }
  });

  const setupButton = document.getElementById('open-setup');
  if (setupButton) setupButton.addEventListener('click', () => showSetup());
  document.getElementById('forgot-password').addEventListener('click', () => {
    showRecoveryCode(document.querySelector('#login-form [name="email"]').value.trim());
  });
}

function showRecoveryCode(emailSeed = '') {
  currentUser = null;
  const email = String(emailSeed || '').trim();
  lastRecoveryNotifiedEmail = '';
  app.innerHTML = `
    <main class="auth-layout">
      ${authIntroMarkup()}
      <section class="auth-card recovery-card">
        <p class="eyebrow">RECUPERAÇÃO DE ACESSO</p>
        <h2>Redefinir senha</h2>
        <p class="muted">Informe o e-mail da conta e o código demonstrativo de seis dígitos.</p>
        <form id="recovery-code-form" class="form-stack">
          <label>E-mail da conta<input name="email" type="email" autocomplete="username" value="${escapeHtml(email)}" placeholder="voce@empresa.com" required></label>
          <label>Código de recuperação<input name="codigo" class="recovery-code-input" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" title="Digite exatamente seis números." placeholder="000000" required><span class="field-help">Como o envio é simulado, qualquer sequência de exatamente seis números será aceita.</span></label>
          <button class="button primary full-width" type="submit">Confirmar</button>
          <button class="button secondary full-width" type="button" id="recovery-back-login">Voltar ao Login</button>
        </form>
      </section>
    </main>`;
  markRequiredFields(app);
  const form = document.getElementById('recovery-code-form');
  const emailInput = form.elements.email;
  const codeInput = form.elements.codigo;
  emailInput.addEventListener('blur', () => showRecoveryToast(emailInput.value));
  if (isValidRecoveryEmail(email)) showRecoveryToast(email);
  const sanitizeRecoveryCode = () => {
    codeInput.value = codeInput.value.replace(/[^0-9]/g, '').slice(0, 6);
    codeInput.setCustomValidity(codeInput.value.length === 6 ? '' : 'Digite os seis números do código de recuperação.');
  };
  codeInput.addEventListener('beforeinput', (event) => {
    if (event.data && /[^0-9]/.test(event.data) && !event.inputType.startsWith('delete')) event.preventDefault();
  });
  codeInput.addEventListener('input', sanitizeRecoveryCode);
  codeInput.addEventListener('paste', (event) => {
    event.preventDefault();
    codeInput.value = (event.clipboardData?.getData('text') || '').replace(/[^0-9]/g, '').slice(0, 6);
    sanitizeRecoveryCode();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const recoveryEmail = emailInput.value.trim().toLowerCase();
    const code = codeInput.value;
    if (!/^\d{6}$/.test(code)) { showNotice(form, 'Digite exatamente seis números no código de recuperação.', 'error'); return; }
    showPasswordReset(recoveryEmail, code);
  });
  document.getElementById('recovery-back-login').addEventListener('click', () => showLogin('', { email }));
}

function showPasswordReset(email, code) {
  currentUser = null;
  app.innerHTML = `
    <main class="auth-layout">
      ${authIntroMarkup()}
      <section class="auth-card recovery-card">
        <p class="eyebrow">RECUPERAÇÃO DE ACESSO</p>
        <h2>Escolha uma nova senha</h2>
        <p class="muted">Use uma senha com pelo menos oito caracteres.</p>
        <form id="recovery-password-form" class="form-stack">
          <label>Nova senha<input name="senha" type="password" minlength="8" autocomplete="new-password" required></label>
          <label>Confirmar nova senha<input name="confirmar_senha" type="password" minlength="8" autocomplete="new-password" required></label>
          <button class="button primary full-width" type="submit">Salvar nova senha</button>
          <button class="button secondary full-width" type="button" id="reset-back-login">Voltar ao Login</button>
        </form>
      </section>
    </main>`;
  applyPasswordVisibility(app);
  markRequiredFields(app);
  const form = document.getElementById('recovery-password-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const button = form.querySelector('button[type="submit"]');
    const password = form.elements.senha.value;
    const confirmation = form.elements.confirmar_senha.value;
    if (password !== confirmation) { showNotice(form, 'As senhas não correspondem. Confira os dois campos.', 'error'); return; }
    button.disabled = true;
    button.textContent = 'Salvando...';
    try {
      await api('/api/auth/password/recovery', {
        method: 'POST',
        body: JSON.stringify({ email, codigo: code, senha: password, confirmar_senha: confirmation })
      });
      showLogin('Senha alterada com sucesso. Entre com sua nova senha.', { type: 'success', email });
    } catch (error) {
      showNotice(form, error.message, 'error');
      button.disabled = false;
      button.textContent = 'Salvar nova senha';
    }
  });
  document.getElementById('reset-back-login').addEventListener('click', () => showLogin('', { email }));
}

function showSetup(message = '') {
  app.innerHTML = `
    <main class="setup-layout">
      <section class="setup-heading">
        <img class="brand-mark logo logo-start" src="/logo-aqualyse-transparent-20261117.png" alt="Aqualyse">
        <p class="eyebrow">CRIE SUA CONTA</p>
        <h1>Cadastre sua empresa na Aqualyse</h1>
        <p class="muted">Você será o primeiro administrador da empresa. Depois do cadastro, poderá criar unidades e adicionar outros usuários com diferentes funções.</p>
      </section>
      <section class="panel setup-panel">
        <h2>Dados da empresa</h2>
        <div id="setup-error" class="notice error-notice" role="alert" ${message ? '' : 'hidden'}>${escapeHtml(message)}</div>
        <form id="setup-form" class="form-stack">
          <label>Nome da empresa<input name="nome_empresa" required maxlength="150"></label>
          <div class="form-grid">
            <label>CNPJ (14 caracteres, numéricos ou alfanuméricos)<input name="cnpj" maxlength="18" autocomplete="off" placeholder="12.ABC.345/01DE-35" required></label>
            <label>E-mail da empresa<input name="email_empresa" type="email" required></label>
          </div>
          <label>Telefone<input name="telefone" inputmode="numeric" maxlength="15" placeholder="(11) 91234-5678" required></label>
          ${addressFieldsMarkup()}
          <div class="section-divider"></div>
          <h2>Primeiro usuário administrador</h2>
          <label>Nome completo<input name="nome" data-person-name="true" required maxlength="150" autocomplete="name"><span class="field-help">Use somente letras e espaços, sem números ou símbolos.</span></label>
          <label>E-mail do usuário<input name="email" type="email" required></label>
          <label>Senha (mínimo de 8 caracteres)<input name="senha" type="password" minlength="8" autocomplete="new-password" required></label>
          <p class="tiny-note">A senha será salva como hash na tabela usuario. Nenhuma senha será criada para a empresa.</p>
          <button class="button primary full-width" type="submit">Criar conta e entrar</button>
          <button class="button secondary full-width" type="button" id="back-login">Já tenho uma conta — entrar</button>
        </form>
      </section>
    </main>`;

  applyPasswordVisibility(app);
  markRequiredFields(app);
  initializeIbgeLocations(app);
  document.getElementById('back-login').addEventListener('click', () => showLogin());
  const setupForm = document.getElementById('setup-form');
  const cnpjInput = setupForm.elements.cnpj;
  const phoneInput = setupForm.elements.telefone;
  const setupNameInput = setupForm.elements.nome;
  setupNameInput.addEventListener('input', () => { setupNameInput.value = setupNameInput.value.replace(/[^\p{L} ]/gu, '').replace(/ {2,}/g, ' ').normalize('NFC'); });
  cnpjInput.addEventListener('input', () => { cnpjInput.value = formatCnpj(cnpjInput.value); });
  phoneInput.addEventListener('input', () => { phoneInput.value = formatPhone(phoneInput.value); });
  setupForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = Object.fromEntries(form.entries());
    const button = event.currentTarget.querySelector('button[type="submit"]');
    const errorBox = document.getElementById('setup-error');
    errorBox.hidden = true;
    body.cnpj = String(body.cnpj).toUpperCase().replace(/[^A-Z0-9]/g, '');
    body.telefone = String(body.telefone || '').replace(/\D/g, '');
    if (!/^[\p{L}]+(?: +[\p{L}]+)*$/u.test(String(body.nome || '').trim().normalize('NFC'))) {
      errorBox.textContent = 'O nome do usuário deve conter somente letras e espaços, sem números ou símbolos.';
      errorBox.hidden = false;
      setupNameInput.focus();
      return;
    }
    if (!cnpjValido(body.cnpj)) {
      errorBox.textContent = /^[A-Z0-9]{14}$/.test(body.cnpj)
        ? 'Os dígitos verificadores do CNPJ não conferem.'
        : 'O CNPJ deve conter 14 letras ou números.';
      errorBox.hidden = false;
      cnpjInput.focus();
      return;
    }
    if (!body.telefone.length) {
      errorBox.textContent = 'Informe o telefone da empresa.';
      errorBox.hidden = false;
      phoneInput.focus();
      return;
    }
    if (body.telefone.length !== 11) {
      errorBox.textContent = 'O telefone deve conter DDD e número, com 11 dígitos.';
      errorBox.hidden = false;
      phoneInput.focus();
      return;
    }
    button.disabled = true;
    button.textContent = 'Cadastrando...';
    try {
      const data = await api('/api/setup/primeiro-acesso', {
        method: 'POST', body: JSON.stringify(body)
      });
      currentUser = data.usuario;
      renderApp();
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
      button.disabled = false;
      button.textContent = 'Criar conta e entrar';
    }
  });
}

function formatCnpj(value) {
  const raw = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 14);
  return [raw.slice(0, 2), raw.slice(2, 5), raw.slice(5, 8), raw.slice(8, 12), raw.slice(12, 14)]
    .filter((part) => part.length).reduce((formatted, part, index) => {
      if (index === 0) return part;
      return formatted + (index === 1 ? '.' : index === 3 ? '/' : index === 4 ? '-' : '.') + part;
    }, '');
}

function cnpjValido(cnpj) {
  const value = String(cnpj || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{14}$/.test(value) || /^([A-Z0-9])\1{13}$/.test(value)) return false;
  const calcDigit = (base) => {
    let sum = 0;
    let weight = 2;
    for (let i = base.length - 1; i >= 0; i -= 1) {
      sum += (base.charCodeAt(i) - 48) * weight;
      weight = weight === 9 ? 2 : weight + 1;
    }
    const digit = 11 - (sum % 11);
    return digit >= 10 ? 0 : digit;
  };
  const firstDigit = calcDigit(value.slice(0, 12));
  const secondDigit = calcDigit(`${value.slice(0, 12)}${firstDigit}`);
  return value.endsWith(`${firstDigit}${secondDigit}`);
}

function formatPhone(value) {
  const raw = String(value || '').replace(/\D/g, '').slice(0, 11);
  if (raw.length <= 2) return raw ? `(${raw}` : '';
  const ddd = `(${raw.slice(0, 2)}) `;
  const number = raw.slice(2);
  return ddd + (number.length <= 5 ? number : `${number.slice(0, 5)}-${number.slice(5, 9)}`);
}

function formatCep(value) {
  const raw = String(value || '').replace(/\D/g, '').slice(0, 8);
  return raw.length > 5 ? `${raw.slice(0, 5)}-${raw.slice(5)}` : raw;
}

document.addEventListener('input', (event) => {
  const input = event.target;
  if (input instanceof HTMLInputElement && input.name === 'uf') {
    input.value = input.value.replace(/[^a-z]/gi, '').toUpperCase().slice(0, 2);
  } else if (input instanceof HTMLInputElement && input.name === 'cep') {
    input.value = formatCep(input.value);
  }
});

const ESTADOS_BR = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
let addressListSequence = 0;

function addressFieldsMarkup(address = {}) {
  addressListSequence += 1;
  const cityListId = `br-cidades-${addressListSequence}`;
  const addressId = addressListSequence;
  return `<div class="address-fields">
    <label>Logradouro<input name="logradouro" maxlength="120" value="${escapeHtml(address.logradouro || '')}" required></label>
    <label>Número<input name="numero" maxlength="20" value="${escapeHtml(address.numero || '')}" required></label>
    <label>Complemento<input name="complemento" maxlength="80" value="${escapeHtml(address.complemento || '')}"></label>
    <label>Bairro<input name="bairro" maxlength="80" value="${escapeHtml(address.bairro || '')}" required></label>
    <label>Cidade<input name="cidade" maxlength="80" list="${cityListId}" data-ibge-city="${addressId}" value="${escapeHtml(address.cidade || '')}" required><datalist id="${cityListId}"></datalist></label>
    <label>Estado<select name="uf" data-ibge-state="${addressId}" data-value="${escapeHtml(address.uf || '')}" required><option value="">Selecione o estado</option>${ESTADOS_BR.map((estado) => `<option value="${estado}" ${estado === address.uf ? 'selected' : ''}>${estado}</option>`).join('')}</select></label>
    <label>CEP<input name="cep" inputmode="numeric" maxlength="9" pattern="\\d{5}-?\\d{3}" title="Informe 8 dígitos" value="${escapeHtml(formatCep(address.cep || ''))}" required></label>
  </div>`;
}

function formatAddress(address = {}) {
  const city = [address.cidade, address.uf].filter(Boolean).join(' - ');
  return [
    [address.logradouro, address.numero].filter(Boolean).join(', '),
    address.complemento,
    address.bairro,
    city,
    address.cep ? `CEP ${address.cep}` : ''
  ].filter(Boolean).join(', ');
}

async function refreshAlertBadge() {
  if (!currentUser) return;
  try {
    const data = await api('/api/alertas/pendentes/contagem');
    const indicator = app.querySelector('[data-page="alertas"] .nav-alert-indicator');
    if (!indicator) return;
    const count = Number(data.pendentes || 0);
    indicator.hidden = count <= 0;
    indicator.title = count ? `${count} alerta(s) aguardam atenção` : '';
    indicator.setAttribute('aria-label', count ? `${count} alerta(s) pendentes` : 'Nenhum alerta pendente');
  } catch (_) {}
}

function navMarkup() {
  const admin = currentUser.perfil === 'Admin_Empresa';
  const manager = currentUser.perfil === 'Gestor';
  const links = [
    ['dashboard', 'Visão geral'],
    ...(admin ? [['empresa', 'Empresa']] : []),
    ['unidades', 'Unidades'],
    ['hidrometros', 'Hidrômetros'],
    ...(admin || manager ? [['usuarios', 'Usuários']] : []),
    ['consumo', 'Consumo de água'],
    ...(!['Operador'].includes(currentUser.perfil) ? [['metas', 'Metas mensais'], ['historico', 'Histórico de consumo']] : []),
    ['alertas', 'Alertas'],
    ['inspecoes', 'Inspeções'],
    ['tarefas', 'Tarefas'],
    ['sobre', 'Sobre'],
    ['configuracoes', 'Configurações']
  ];
  return links.map(([page, label]) => `
    <button type="button" class="nav-link ${currentPage === page ? 'active' : ''}" data-page="${page}">
      ${label}${page === 'alertas' ? '<span class="nav-alert-indicator" aria-label="Alertas pendentes" title="Existem alertas pendentes" hidden>!</span>' : ''}
    </button>`).join('');
}

function renderApp(page = 'dashboard') {
  if (!currentUser) return showLogin();
  if ((page === 'empresa' && currentUser.perfil !== 'Admin_Empresa') ||
      (['metas', 'historico'].includes(page) && currentUser.perfil === 'Operador') ||
      (page === 'usuarios' && !['Admin_Empresa', 'Gestor'].includes(currentUser.perfil))) page = 'dashboard';
  try { alertSoundEnabled = window.localStorage.getItem(`aqualyse-alert-sound:${currentUser.id_usuario}`) !== 'false'; } catch (_) { alertSoundEnabled = true; }
  const previousScrollY = window.scrollY;
  const previousNavScrollLeft = app.querySelector('.main-nav')?.scrollLeft || 0;
  currentPage = page;
  if (consumptionRefreshTimer) { window.clearInterval(consumptionRefreshTimer); consumptionRefreshTimer = null; }
  if (alertBadgeTimer) { window.clearInterval(alertBadgeTimer); alertBadgeTimer = null; }
  app.innerHTML = `
    <div class="app-layout">
      <aside class="sidebar">
        <div class="side-brand"><img class="brand-mark small logo" src="/logo-aqualyse-transparent-20261117.png" alt="Aqualyse"><div><strong>Aqualyse</strong><span>PLATAFORMA</span></div></div>
        <nav class="main-nav">${navMarkup()}</nav>
        <div class="sidebar-bottom">
          <div class="user-mini"><div class="avatar">${escapeHtml((currentUser.nome || 'U').slice(0, 1).toUpperCase())}</div><div class="user-mini-copy"><strong>${escapeHtml(currentUser.nome)}</strong><span>${escapeHtml(profileLabel(currentUser.perfil))}</span></div></div>
          <button id="logout-button" class="logout-button" type="button">Sair da conta <span>↗</span></button>
        </div>
      </aside>
      <main class="main-area">
        <header class="topbar">
          <div><span class="eyebrow">GESTÃO DE ÁGUA</span><h1 id="page-heading">Visão geral</h1></div>
          <div class="topbar-user"><span class="status-pill"><i></i> Ambiente de demonstração</span></div>
        </header>
        <section id="page-content" class="page-content"><div class="panel loading-card">Carregando informações...</div></section>
      </main>
    </div>`;

  app.querySelectorAll('[data-page]').forEach((button) => {
    button.addEventListener('click', () => renderApp(button.dataset.page));
  });
  refreshAlertBadge();
  alertBadgeTimer = window.setInterval(refreshAlertBadge, 15000);
  startSimulationStatusSync();
  document.getElementById('logout-button').addEventListener('click', async () => {
    if (simulationTimer) { window.clearInterval(simulationTimer); simulationTimer = null; }
    simulationActive = false;
    if (alertBadgeTimer) { window.clearInterval(alertBadgeTimer); alertBadgeTimer = null; }
    if (simulationStatusTimer) { window.clearInterval(simulationStatusTimer); simulationStatusTimer = null; }
    try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) {}
    showLogin();
  });
  Promise.resolve(loadPage(page)).then(() => {
    window.requestAnimationFrame(() => {
      window.scrollTo(0, previousScrollY);
      const nav = app.querySelector('.main-nav');
      if (nav) nav.scrollLeft = previousNavScrollLeft;
      if (pendingSectionScroll) {
        const target = document.getElementById(pendingSectionScroll);
        if (target) { target.scrollIntoView({ behavior: 'smooth', block: 'start' }); pendingSectionScroll = ''; }
      }
    });
  });
}

let pendingSectionScroll = '';

function setContent(title, html) {
  const heading = document.getElementById('page-heading');
  const content = document.getElementById('page-content');
  if (heading) heading.textContent = title;
  if (content) {
    content.innerHTML = html;
    applyPasswordVisibility(content);
    markRequiredFields(content);
    initializeIbgeLocations(content);
    bindMetricActions(content);
  }
}

function markRequiredFields(root) {
  root.querySelectorAll('form').forEach((form) => {
    const forceMarks = ['setup-form', 'company-edit-form', 'unit-form'].includes(form.id) || root.dataset.forceRequiredMarks === 'true';
    const requiredCount = form.querySelectorAll(':required').length;
    if (requiredCount < 2) return;
    form.querySelectorAll('label').forEach((label) => {
      const requiredControl = label.querySelector(':required');
      if (!requiredControl || /\*\s*$/.test(label.textContent.trim())) return;
      const tag = requiredControl.tagName;
      const type = String(requiredControl.type || '').toLowerCase();
      const wording = label.textContent.toLocaleLowerCase('pt-BR');
      const forceField = forceMarks && /^(nome_empresa|cnpj|email_empresa|telefone|logradouro|numero|bairro|cidade|uf|cep|nome_unidade)$/.test(requiredControl.name);
      if (forceMarks && !forceField) return;
      if (!forceField && (tag === 'SELECT' || ['email', 'password', 'checkbox', 'radio', 'submit', 'hidden'].includes(type) ||
          /(unidade|usuário|usuario|operador|perfil|status|estado|\buf\b)/i.test(wording))) return;
      const firstControl = [...label.children].find((node) => ['INPUT', 'SELECT', 'TEXTAREA'].includes(node.tagName) || node.contains(requiredControl));
      const beforeControl = [];
      for (const node of [...label.childNodes]) { if (node === firstControl) break; beforeControl.push(node); }
      if (!beforeControl.some((node) => node.textContent?.trim())) return;
      let caption = label.querySelector(':scope > .label-caption');
      if (!caption) {
        caption = document.createElement('span'); caption.className = 'label-caption';
        beforeControl.forEach((node) => caption.appendChild(node));
        label.insertBefore(caption, firstControl);
      }
      const requiredMark = document.createElement('span'); requiredMark.className = 'required-mark'; requiredMark.setAttribute('aria-hidden', 'true'); requiredMark.textContent = '*';
      caption.appendChild(requiredMark);
    });
  });
}

async function initializeIbgeLocations(root) {
  const fields = [...root.querySelectorAll('[data-ibge-state]')];
  if (!fields.length) return;
  let states;
  try {
    const response = await fetch('https://servicodados.ibge.gov.br/api/v1/localidades/estados?orderBy=nome');
    if (!response.ok) throw new Error('IBGE indisponível');
    states = await response.json();
  } catch (_) {
    return;
  }
  for (const stateField of fields) {
    const selectedUf = stateField.dataset.value || stateField.value;
    stateField.innerHTML = `<option value="">Selecione o estado</option>${states.map((state) => `<option value="${escapeHtml(state.sigla)}" data-ibge-id="${Number(state.id)}" ${state.sigla === selectedUf ? 'selected' : ''}>${escapeHtml(state.nome)} (${escapeHtml(state.sigla)})</option>`).join('')}`;
    const addressId = stateField.dataset.ibgeState;
    const cityField = root.querySelector(`[data-ibge-city="${addressId}"]`);
    const loadCities = async () => {
      const option = stateField.selectedOptions[0];
      const list = cityField ? document.getElementById(cityField.getAttribute('list')) : null;
      if (!option?.dataset.ibgeId || !list) return;
      try {
        const response = await fetch(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${Number(option.dataset.ibgeId)}/municipios?orderBy=nome`);
        if (!response.ok) throw new Error('IBGE indisponível');
        const cities = await response.json();
        list.innerHTML = cities.map((city) => `<option value="${escapeHtml(city.nome)}"></option>`).join('');
      } catch (_) { /* A cidade continua editável para preenchimento manual. */ }
    };
    stateField.addEventListener('change', loadCities);
    await loadCities();
  }
}

function metricCard(label, value, detail, icon, action = '', active = false) {
  const iconMarkup = action
    ? `<button type="button" class="metric-icon metric-icon-button" data-metric-action="${escapeHtml(action)}" aria-label="${escapeHtml(`Abrir ${label}`)}" title="${escapeHtml(`Abrir ${label}`)}" aria-pressed="${active}">${icon}</button>`
    : `<span class="metric-icon">${icon}</span>`;
  return `<article class="metric-card"><div class="metric-top"><span>${escapeHtml(label)}</span>${iconMarkup}</div><strong>${escapeHtml(value)}</strong><p>${escapeHtml(detail)}</p></article>`;
}

function bindMetricActions(root) {
  root.querySelectorAll('[data-metric-action]').forEach((button) => {
    button.addEventListener('click', () => {
      const action = button.dataset.metricAction || '';
      if (action.startsWith('navigate:')) {
        const page = action.slice('navigate:'.length);
        renderApp(page);
        return;
      }
      if (action.startsWith('consumption-month:')) {
        const month = action.slice('consumption-month:'.length);
        if (/^\d{4}-\d{2}$/.test(month) && month <= getCurrentMonthValue()) {
          consumptionSelectedMonth = month;
          try { window.sessionStorage.setItem(`consumoMes:${currentUser.id_usuario}`, month); } catch (_) {}
        }
        renderApp('consumo');
        return;
      }
      if (action.startsWith('scroll:')) {
        const targetId = action.slice('scroll:'.length);
        const target = document.getElementById(targetId);
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        else pendingSectionScroll = targetId;
        return;
      }
      if (action.startsWith('alert-level:')) {
        const level = action.slice('alert-level:'.length);
        alertLevelFilter = alertLevelFilter === level ? '' : level;
        saveAlertFilters();
        pendingSectionScroll = 'alert-list-panel';
        renderApp('alertas');
        return;
      }
      if (action.startsWith('alert-period:')) {
        const month = action.slice('alert-period:'.length);
        if (/^\d{4}-\d{2}$/.test(month)) {
          alertFilterYear = month.slice(0, 4);
          alertFilterMonth = month.slice(5, 7);
          alertStatusFilter = 'all';
          alertLevelFilter = '';
          saveAlertFilters();
        }
        renderApp('alertas');
        return;
      }
      if (action.startsWith('inspection-status:')) {
        inspectionStatusFilter = action.slice('inspection-status:'.length);
        showInspectionHistory = inspectionStatusFilter !== 'active';
        pendingSectionScroll = 'inspection-list-panel';
        renderApp('inspecoes');
        return;
      }
    });
  });
}

function formatCurrency(value) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value || 0));
}

function parseBrazilianMoney(value) {
  const raw = String(value || '').trim();
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{0,2})?$/.test(raw)) return NaN;
  return Number(raw.replace(/\./g, '').replace(',', '.'));
}

// Larguras FIXAS (em px) das colunas das tabelas.
// Cada coluna tem sempre a mesma largura, independente do texto que ela contém e do tamanho da tela;
// se a tabela for mais larga que o bloco, o bloco ganha rolagem horizontal (.table-wrap).
// Para ajustar uma coluna, basta alterar o número correspondente ao título dela.
const TABLE_COLUMN_WIDTHS = [
  [/^unidade$/i, 150],
  [/^unidades\b/i, 240],
  [/^hidrômetro$/i, 130],
  [/^identificação$/i, 200],
  [/^data e hora$/i, 150],
  [/^data$/i, 140],
  [/^data de cadastro$/i, 140],
  [/^criada em$/i, 140],
  [/^prazo$/i, 140],
  [/^mês$/i, 140],
  [/^consumo (do período|no intervalo|faturado)$/i, 150],
  [/^consumo acumulado$/i, 210],
  [/^leitura total/i, 150],
  [/^leituras anterior e atual$/i, 220],
  [/^limite mensal$/i, 120],
  [/^valor$/i, 110],
  [/^endereço$/i, 260],
  [/^descrição$/i, 200],
  [/^usuário$/i, 190],
  [/^perfil$/i, 120],
  [/^operador$/i, 120],
  [/^responsável$/i, 130],
  [/^tarefa$/i, 200],
  [/^código$/i, 70],
  [/^alerta$/i, 150],
  [/^atividade registrada$/i, 200],
  [/^resultado( da execução| esperado)$/i, 170],
  [/^resultado$/i, 140],
  [/^problema\?$/i, 130],
  [/^situação$/i, 150],
  [/^status$/i, 110]
];
const TABLE_COLUMN_DEFAULT_WIDTH = 140;
// Larguras próprias de uma tabela (pela classe dela), usadas no lugar das gerais acima.
// Tarefas tem 9 colunas; com as larguras gerais somaria 1320px e não caberia no bloco em notebooks.
const TABLE_COLUMN_WIDTH_OVERRIDES = {
  'tasks-table': {
    actions: 90,
    columns: [
      [/^tarefa$/i, 140], [/^unidade$/i, 95], [/^responsável$/i, 95], [/^prazo$/i, 134], [/^status$/i, 100],
      [/^criada em$/i, 134], [/^resultado esperado$/i, 110], [/^resultado da execução$/i, 110]
    ]
  }
};
// Casa somente com o título "Ações"/"Ação" (a regex antiga /ação/ casava com "Identificação" e "Situação" e não casava com "Ações").
const TABLE_ACTIONS_HEADER = /^a(ções|ção)$/i;
const TABLE_ACTIONS_WIDTH = { withDelete: 150, editOnly: 110 };

function tableColumnWidth(header, hasDeleteButton, tableClass = '') {
  const override = tableClass.split(/\s+/).map((name) => TABLE_COLUMN_WIDTH_OVERRIDES[name]).find(Boolean);
  if (TABLE_ACTIONS_HEADER.test(header)) return override?.actions ?? (hasDeleteButton ? TABLE_ACTIONS_WIDTH.withDelete : TABLE_ACTIONS_WIDTH.editOnly);
  const match = override?.columns.find(([pattern]) => pattern.test(header)) || TABLE_COLUMN_WIDTHS.find(([pattern]) => pattern.test(header));
  return match ? match[1] : TABLE_COLUMN_DEFAULT_WIDTH;
}

function tableMarkup(headers, rows, emptyText = 'Nenhum registro para exibir.', tableClass = '') {
  if (!rows.length) return `<div class="empty-state">${escapeHtml(emptyText)}</div>`;
  const columnClass = (header) => TABLE_ACTIONS_HEADER.test(header) ? 'col-actions' : /status|situação|perfil/i.test(header) ? 'col-status' : /consumo|leitura|limite|valor|prazo|código/i.test(header) ? 'col-num' : 'col-text';
  const classes = headers.map(columnClass);
  const hasDeleteButton = rows.some((row) => row.includes('danger-button'));
  const columnWidths = headers.map((header) => tableColumnWidth(header, hasDeleteButton, tableClass));
  const tableWidth = columnWidths.reduce((sum, width) => sum + width, 0);
  return `<div class="table-wrap"><table class="app-table ${escapeHtml(tableClass)}" style="--table-columns:${headers.length};width:${tableWidth}px" data-col-widths="${columnWidths.join(',')}"><colgroup>${classes.map((name, index) => `<col class="${name}" style="width:${columnWidths[index]}px">`).join('')}</colgroup><thead><tr>${headers.map((header, index) => `<th class="${classes[index]}">${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => {
    let index = 0;
    return row.replace(/<td(?=[\s>])([^>]*)>/g, (cell, attrs) => {
      const name = classes[index++] || 'col-text';
      const existingClass = attrs.match(/\bclass="([^"]*)"/);
      return existingClass ? `<td${attrs.replace(existingClass[0], `class="${existingClass[1]} ${name}"`)}>` : `<td class="${name}"${attrs}>`;
    });
  }).join('')}</tbody></table></div>`;
}

// Faz a tabela ocupar toda a largura do bloco SEM mexer na 1ª coluna:
// a 1ª coluna mantém a largura fixa e o espaço que sobra é repartido entre as demais,
// proporcionalmente às larguras-base (TABLE_COLUMN_WIDTHS). Se o bloco for menor que a soma
// das colunas, vale a largura-base e o bloco rola na horizontal.
function fitTableColumns(root = document) {
  root.querySelectorAll('table.app-table[data-col-widths]').forEach((table) => {
    const base = table.dataset.colWidths.split(',').map(Number);
    const available = Math.floor(table.parentElement.clientWidth);
    const baseTotal = base.reduce((sum, width) => sum + width, 0);
    const widths = base.slice();
    if (base.length > 1 && available > baseTotal) {
      const extra = available - baseTotal;
      const flexTotal = baseTotal - base[0];
      let used = 0;
      for (let i = 1; i < widths.length; i++) {
        const add = Math.floor(extra * base[i] / flexTotal);
        widths[i] += add;
        used += add;
      }
      widths[widths.length - 1] += extra - used;
    }
    table.style.width = `${widths.reduce((sum, width) => sum + width, 0)}px`;
    table.querySelectorAll(':scope > colgroup > col').forEach((col, i) => { col.style.width = `${widths[i]}px`; });
  });
}

let fitTablesQueued = false;
function queueFitTables() {
  if (fitTablesQueued) return;
  fitTablesQueued = true;
  requestAnimationFrame(() => { fitTablesQueued = false; fitTableColumns(); });
}
// Reajusta sempre que uma tabela é (re)desenhada ou a janela muda de tamanho.
window.addEventListener('resize', queueFitTables);
new MutationObserver(queueFitTables).observe(document.body, { childList: true, subtree: true });

function actionCell(id, options = {}) {
  if (!options.edit && !options.remove) return '';
  return `<td><div class="row-actions">${options.edit ? `<button type="button" class="button secondary row-action" data-record-edit="${Number(id)}">Editar</button>` : ''}${options.remove ? `<button type="button" class="button row-action danger-button" data-record-delete="${Number(id)}">Excluir</button>` : ''}</div></td>`;
}

function requestPasswordConfirmation(title = 'Confirmar sua senha', description = 'Digite a senha do usuário conectado para continuar.') {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'edit-dialog-backdrop';
    backdrop.innerHTML = `<section class="edit-dialog password-confirm-dialog" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}"><div class="edit-dialog-heading"><h2>${escapeHtml(title)}</h2><button type="button" class="edit-dialog-close" aria-label="Fechar">×</button></div><form class="edit-dialog-form"><p class="muted">${escapeHtml(description)}</p><label class="edit-dialog-field">Senha atual<input name="senha_confirmacao" type="password" autocomplete="current-password" required></label><div class="form-actions"><button type="button" class="button secondary edit-dialog-cancel">Cancelar</button><button type="submit" class="button primary">Confirmar</button></div></form></section>`;
    document.body.appendChild(backdrop);
    applyPasswordVisibility(backdrop);
    markRequiredFields(backdrop);
    const close = (value) => { backdrop.remove(); resolve(value); };
    backdrop.querySelector('.edit-dialog-close').addEventListener('click', () => close(null));
    backdrop.querySelector('.edit-dialog-cancel').addEventListener('click', () => close(null));
    backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(null); });
    backdrop.querySelector('form').addEventListener('submit', (event) => {
      event.preventDefault();
      const password = String(new FormData(event.currentTarget).get('senha_confirmacao') || '');
      if (password) close(password);
    });
    backdrop.querySelector('input').focus();
  });
}

function bindRecordActions(page, editHandler, deleteEndpoint, options = {}) {
  const content = document.getElementById('page-content');
  if (!content) return;
  content.querySelectorAll('[data-record-edit]').forEach((button) => {
    button.addEventListener('click', async () => {
      try { await editHandler(Number(button.dataset.recordEdit)); }
      catch (error) { showGlobalNotice(error.message, 'error'); }
    });
  });
  content.querySelectorAll('[data-record-delete]').forEach((button) => {
    button.addEventListener('click', async () => {
      const id = Number(button.dataset.recordDelete);
      if (!window.confirm(`Tem certeza de que deseja excluir o registro #${id}? Essa ação não pode ser desfeita.`)) return;
      try {
        const password = options.requirePassword
          ? await requestPasswordConfirmation('Confirmar exclusão', 'Por segurança, confirme sua senha antes de excluir este registro.')
          : null;
        if (options.requirePassword && !password) return;
        const result = await api(`${deleteEndpoint}/${id}`, {
          method: 'DELETE',
          ...(options.requirePassword ? { body: JSON.stringify({ senha_confirmacao: password }) } : {})
        });
        renderApp(page);
        setTimeout(() => showGlobalNotice(result.mensagem || 'Registro excluído.', 'success'), 80);
      } catch (error) { showGlobalNotice(error.message, 'error'); }
    });
  });
}

function askFields(fields) {
  const body = {};
  for (const field of fields) {
    const value = window.prompt(field.label, field.value == null ? '' : String(field.value));
    if (value === null) return null;
    body[field.name] = field.number ? Number(value) : value;
  }
  return body;
}

function datetimeLocalValue(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 16).replace(' ', 'T');
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function dateInputValue(value) { return value ? datetimeLocalValue(value).slice(0, 10) : ''; }
function timeInputValue(value) { return value ? datetimeLocalValue(value).slice(11, 16) : ''; }
function localTimeInputValue(date = new Date()) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function combineDateAndTime(date, time, label) {
  const day = String(date || '').trim();
  const hour = String(time || '').trim();
  if (!day && !hour) return '';
  if (!day || !hour) throw new Error(`Preencha a data e o horário${label ? ` ${label}` : ''}, ou deixe os dois campos vazios.`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(hour)) {
    throw new Error('Informe uma data e um horário válidos.');
  }
  return `${day} ${hour}:00`;
}

function editRecordForm(title, fields, options = {}) {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'edit-dialog-backdrop';
    if (/^Editar (?:unidade|empresa)/i.test(title)) backdrop.dataset.forceRequiredMarks = 'true';
    const dialogFields = options.requirePassword
      ? [...fields, { name: 'senha_confirmacao', label: 'Confirme sua senha para salvar', type: 'password', required: true }]
      : fields;
    const fieldMarkup = dialogFields.map((field) => {
      const stateListId = field.states ? `br-estados-${++addressListSequence}` : '';
      const value = field.type === 'datetime-local' ? datetimeLocalValue(field.value) : (field.value ?? '');
      const common = `name="${escapeHtml(field.name)}" ${field.required ? 'required' : ''} ${field.maxlength ? `maxlength="${Number(field.maxlength)}"` : ''} ${field.max ? `max="${escapeHtml(field.max)}"` : ''} ${field.pattern ? `pattern="${escapeHtml(field.pattern)}"` : ''} ${stateListId ? `list="${stateListId}"` : ''} ${field.personName ? 'data-person-name="true" title="Use somente letras e espaços"' : ''}`;
      let control;
      if (field.type === 'select') {
        control = `<select ${common}>${(field.options || []).map((option) => `<option value="${escapeHtml(option.value)}" ${String(option.value) === String(value) ? 'selected' : ''}>${escapeHtml(option.label)}</option>`).join('')}</select>`;
      } else if (field.type === 'multiselect') {
        const selectedValues = new Set((Array.isArray(value) ? value : []).map(String));
        control = `<select ${common} multiple size="${Math.min(6, Math.max(3, (field.options || []).length))}" class="edit-dialog-multiselect">${(field.options || []).map((option) => `<option value="${escapeHtml(option.value)}" ${selectedValues.has(String(option.value)) ? 'selected' : ''}>${escapeHtml(option.label)}</option>`).join('')}</select><span class="field-help">Use Ctrl (ou Command no Mac) para selecionar mais de uma unidade.</span>`;
      } else if (field.type === 'textarea') {
        control = `<textarea ${common} rows="${Number(field.rows || 3)}">${escapeHtml(value)}</textarea>`;
      } else {
        control = `<input ${common} type="${escapeHtml(field.type || 'text')}" value="${escapeHtml(value)}" ${field.step ? `step="${escapeHtml(field.step)}"` : ''} ${field.min !== undefined ? `min="${escapeHtml(field.min)}"` : ''}>`;
      }
      const stateOptions = field.states ? `<datalist id="${stateListId}">${ESTADOS_BR.map((estado) => `<option value="${estado}"></option>`).join('')}</datalist>` : '';
      return `<label class="edit-dialog-field">${escapeHtml(field.label)}${control}${stateOptions}</label>`;
    }).join('');
    backdrop.innerHTML = `<section class="edit-dialog" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}"><div class="edit-dialog-heading"><h2>${escapeHtml(title)}</h2><button type="button" class="edit-dialog-close" aria-label="Fechar">×</button></div><form class="edit-dialog-form"><div class="edit-dialog-fields">${fieldMarkup}</div><div class="form-actions"><button type="button" class="button secondary edit-dialog-cancel">Cancelar</button><button type="submit" class="button primary">Salvar alterações</button></div></form></section>`;
    document.body.appendChild(backdrop);
    applyPasswordVisibility(backdrop);
    markRequiredFields(backdrop);
    backdrop.querySelectorAll('[data-person-name]').forEach((input) => input.addEventListener('input', () => { input.value = input.value.replace(/[^\p{L} ]/gu, '').replace(/ {2,}/g, ' ').normalize('NFC'); }));
    const close = (value) => { backdrop.remove(); resolve(value); };
    backdrop.querySelector('.edit-dialog-close').addEventListener('click', () => close(null));
    backdrop.querySelector('.edit-dialog-cancel').addEventListener('click', () => close(null));
    backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(null); });
    const dialogForm = backdrop.querySelector('form');
    const syncResultRequirement = () => {
      const statusField = dialogForm.elements.status;
      const resultField = dialogForm.elements.resultado;
      if (!statusField || !resultField) return;
      const required = statusField.value === 'Concluida';
      resultField.required = required;
      resultField.setCustomValidity(required && !resultField.value.trim() ? 'Informe o que foi realizado ou resolvido para concluir.' : '');
    };
    dialogForm.elements.status?.addEventListener('change', syncResultRequirement);
    dialogForm.elements.resultado?.addEventListener('input', syncResultRequirement);
    syncResultRequirement();
    dialogForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      syncResultRequirement();
      if (!dialogForm.reportValidity()) return;
      const formData = new FormData(event.currentTarget);
      const body = {};
      for (const field of dialogFields) {
        const value = field.type === 'multiselect' ? formData.getAll(field.name) : formData.get(field.name);
        body[field.name] = field.number
          ? (Array.isArray(value) ? value.map(Number) : (value !== '' && value !== null ? Number(value) : value))
          : value;
      }
      if (options.onSubmit) {
        const submitButton = dialogForm.querySelector('[type="submit"]');
        submitButton.disabled = true;
        try {
          const saved = await options.onSubmit(body);
          if (saved !== false) close(body);
        } catch (error) {
          showNotice(dialogForm, error.message, 'error');
        } finally { submitButton.disabled = false; }
      } else close(body);
    });
    const firstInput = backdrop.querySelector('input, select, textarea');
    if (firstInput) firstInput.focus();
  });
}

async function loadPage(page) {
  try {
    if (page === 'dashboard') return await renderDashboard();
    if (page === 'empresa') return await renderEmpresa();
    if (page === 'unidades') return await renderUnidades();
    if (page === 'hidrometros') return await renderHidrometros();
    if (page === 'usuarios') return await renderUsuarios();
    if (page === 'consumo') return await renderConsumo();
    if (page === 'metas') return await renderMetas();
    if (page === 'historico') return await renderHistoricoConsumo();
    if (page === 'alertas') return await renderAlertas();
    if (page === 'inspecoes') return await renderInspecoes();
    if (page === 'tarefas') return await renderTarefas();
    if (page === 'configuracoes') return renderConfiguracoes();
    if (page === 'sobre') return renderSobre();
    renderApp('dashboard');
  } catch (error) {
    setContent('Não foi possível carregar', `<div class="notice error-notice">${escapeHtml(error.message)}</div><button class="button secondary" id="retry-button">Tentar novamente</button>`);
    const retry = document.getElementById('retry-button');
    if (retry) retry.addEventListener('click', () => loadPage(page));
  }
}

function renderConfiguracoes() {
  const themeOptions = [
    { value: 'light', label: 'Tema claro', description: 'Fundo claro e elementos em azul, ideal para ambientes bem iluminados.', icon: '☀' },
    { value: 'dark', label: 'Tema escuro', description: 'Fundo escuro e textos claros, confortável em ambientes com pouca luz.', icon: '☾' }
  ];
  const options = themeOptions.map((option) => `
    <button type="button" class="theme-option ${currentTheme === option.value ? 'selected' : ''}" data-theme-choice="${option.value}" aria-pressed="${currentTheme === option.value}">
      <span class="theme-option-icon" aria-hidden="true">${option.icon}</span>
      <span class="theme-option-copy"><strong>${option.label}</strong><small>${option.description}</small></span>
      <span class="theme-option-check" aria-hidden="true">${currentTheme === option.value ? '✓' : ''}</span>
    </button>`).join('');
  setContent('Configurações', `
    <div class="page-intro"><div><h2>Personalização</h2><p class="muted">Escolha a aparência da plataforma. Sua preferência fica salva neste dispositivo.</p></div></div>
    <section class="panel form-panel settings-panel">
      <div class="panel-heading"><div><h2>Tema da plataforma</h2><p>Você pode alternar entre o tema claro e o tema escuro sempre que quiser.</p></div></div>
      <div class="theme-options">${options}</div>
    </section>`);
  const content = document.getElementById('page-content');
  content?.insertAdjacentHTML('beforeend', `<section class="panel form-panel settings-panel"><div class="panel-heading"><div><h2>Som dos alertas</h2><p>Ative o som para ser avisado quando a simulação criar um novo alerta.</p></div><button type="button" class="button ${alertSoundEnabled ? 'secondary' : 'primary'}" id="alert-sound-setting" aria-pressed="${alertSoundEnabled}">${alertSoundEnabled ? 'Desativar som' : 'Ativar som'}</button></div><p class="muted">${alertSoundEnabled ? 'O som está ativado neste dispositivo para sua conta.' : 'O som está desativado.'}</p></section>`);
  document.getElementById('alert-sound-setting')?.addEventListener('click', (event) => {
    alertSoundEnabled = !alertSoundEnabled;
    try { window.localStorage.setItem(`aqualyse-alert-sound:${currentUser.id_usuario}`, String(alertSoundEnabled)); } catch (_) {}
    if (alertSoundEnabled) playAlertTone();
    renderConfiguracoes();
  });
  document.querySelectorAll('[data-theme-choice]').forEach((button) => {
    button.addEventListener('click', () => {
      applyTheme(button.dataset.themeChoice, true);
      document.querySelectorAll('[data-theme-choice]').forEach((option) => {
        const selected = option.dataset.themeChoice === currentTheme;
        option.classList.toggle('selected', selected);
        option.setAttribute('aria-pressed', String(selected));
        option.querySelector('.theme-option-check').textContent = selected ? '✓' : '';
      });
      showGlobalNotice(`Tema ${currentTheme === 'dark' ? 'escuro' : 'claro'} aplicado.`, 'success');
    });
  });
}

async function renderDashboard() {
  if (!dashboardAlertMonth) {
    dashboardAlertMonth = window.sessionStorage.getItem(`dashboardAvisosMes:${currentUser.id_usuario}`) || getCurrentMonthValue();
  }
  if (dashboardAlertMonth > getCurrentMonthValue()) dashboardAlertMonth = getCurrentMonthValue();
  const data = await api(`/api/dashboard?mes=${encodeURIComponent(dashboardAlertMonth)}`);
  const s = data.resumo;
  const rows = data.recentes.map((row) => `<tr>
    <td>${escapeHtml(row.nome_unidade)}</td>
    <td>${escapeHtml(row.numero_serie)}</td>
    <td>${formatDateTimeDisplay(row.data_hora_leitura)}</td>
    <td>${formatConsumption(row.consumo_periodo_m3)}</td>
    <td>${formatConsumption(row.leitura_total_m3)}</td>
  </tr>`);
  const operator = currentUser.perfil === 'Operador';
  let goalAttention = [];
  let exceededGoals = [];
  let reachedGoals = [];
  if (!operator) {
    const [goalData, configData] = await Promise.all([api('/api/metas'), api('/api/configuracoes/unidades')]);
    const thresholds = new Map(configData.configuracoes.map((item) => [Number(item.id_unidade), Number(item.percentual_alerta_preventivo || 80)]));
    const monthGoals = goalData.metas.filter((meta) => String(meta.periodo_inicio).slice(0, 7) === dashboardAlertMonth && meta.status !== 'Cancelada');
    exceededGoals = monthGoals.filter((meta) => Number(meta.consumo_real) > Number(meta.limite_consumo_m3));
    reachedGoals = monthGoals.filter((meta) => Number(meta.consumo_real) === Number(meta.limite_consumo_m3));
    goalAttention = monthGoals.filter((meta) => meta.status === 'Ativa'
      && Number(meta.consumo_real) < Number(meta.limite_consumo_m3)
      && Number(meta.consumo_real) >= Number(meta.limite_consumo_m3) * (thresholds.get(Number(meta.id_unidade)) || 80) / 100);
  }
  const dashboardAttention = [...exceededGoals.map((item) => ({ ...item, tipo: 'Meta ultrapassada' })),
    ...reachedGoals.map((item) => ({ ...item, tipo: 'Meta atingida' })),
    ...goalAttention.map((item) => ({ ...item, tipo: 'Alerta preventivo' }))];
  const goalDisplayFactor = consumptionUnit === 'L' ? 1000 : 1;
  const goalDisplayUnit = consumptionUnit === 'L' ? 'L' : 'm³';
  setContent('Visão geral', `
    <div class="welcome-row"><div><h2>Olá, ${escapeHtml(currentUser.nome.split(' ')[0])}!</h2><p class="muted">O consumo, os alertas e as leituras acompanham o mês selecionado.</p></div>
      ${currentUser.perfil === 'Admin_Empresa' ? '<button class="button primary" id="simulate-dashboard">Abrir simulação</button>' : ''}
    </div>
    <div class="metrics-grid">
      ${metricCard('Unidades acessíveis', s.unidades, 'Unidades da sua empresa', '⌂', 'navigate:unidades')}
      ${metricCard('Hidrômetros', s.hidrometros, 'Equipamentos cadastrados', '◉', 'navigate:hidrometros')}
      ${metricCard('Consumo no mês', formatConsumption(s.consumoMes), `Soma do consumo registrado em ${monthName(dashboardAlertMonth)}`, '↗', `consumption-month:${dashboardAlertMonth}`)}
      ${metricCard('Alertas no mês', s.avisosRegistrados, `Mês consultado: ${monthName(dashboardAlertMonth)}`, '!', `alert-period:${dashboardAlertMonth}`)}
    </div>
    ${!operator ? `<div class="dashboard-attention ${dashboardAttention.length ? 'has-attention' : ''}"><strong>${exceededGoals.length ? `Meta mensal ultrapassada em ${exceededGoals.length} unidade(s)` : (reachedGoals.length ? `Meta atingida em ${reachedGoals.length} unidade(s)` : (goalAttention.length ? `Alerta preventivo em ${goalAttention.length} unidade(s)` : 'Consumo dentro do acompanhamento preventivo'))}</strong><span>${dashboardAttention.length ? dashboardAttention.map((item) => `${escapeHtml(item.tipo)} — ${escapeHtml(item.nome_unidade)} (${formatNumber(Number(item.consumo_real) * goalDisplayFactor)} ${goalDisplayUnit} de ${formatNumber(Number(item.limite_consumo_m3) * goalDisplayFactor)} ${goalDisplayUnit})`).join(' · ') : `Nenhuma unidade atingiu seu percentual preventivo nem ultrapassou a meta em ${escapeHtml(monthName(dashboardAlertMonth))}.`}</span><button type="button" class="text-button" id="go-goals">Ver metas →</button></div>` : ''}
    <section class="panel content-panel peak-pattern-panel"><div class="panel-heading peak-pattern-heading"><div><h2>Alertas por horário</h2><p>Alertas agrupados pelo horário em que ocorreram no mês selecionado.</p></div><label class="peak-month-filter">Mês consultado<input type="month" id="dashboard-alert-month" value="${escapeHtml(dashboardAlertMonth)}" max="${escapeHtml(getCurrentMonthValue())}" required></label></div>
      ${renderAlertHourChart(data.avisosPorHora || [], dashboardAlertMonth)}
      <p class="field-help">Essa distribuição ajuda a perceber horários recorrentes que merecem verificação. Como o projeto usa leituras simuladas, os padrões servem para demonstrar a funcionalidade e não confirmam falhas reais.</p>
    </section>
    <section class="panel content-panel"><div class="panel-heading"><div><h2>Leituras do mês</h2><p>Registros mais recentes de ${escapeHtml(monthName(dashboardAlertMonth))} nas unidades acessíveis.</p></div><button class="text-button" id="${operator ? 'go-alerts' : 'go-consumption'}">${operator ? 'Ver alertas →' : 'Ver histórico →'}</button></div>
      ${tableMarkup(['Unidade', 'Hidrômetro', 'Data e hora', 'Consumo do período', 'Leitura total'], rows, 'Ainda não há leituras registradas.', 'table-centered')}
    </section>
    <div class="info-strip"><span class="info-symbol">i</span><div><strong>Sobre a simulação</strong><p>A simulação gera leituras fictícias e as grava no histórico. Ela representa o envio de dados, mas não se conecta a hidrômetros ou APIs reais.</p></div></div>`);
  const simulate = document.getElementById('simulate-dashboard');
  if (simulate) simulate.addEventListener('click', () => renderApp('consumo'));
  const historyButton = document.getElementById(operator ? 'go-alerts' : 'go-consumption');
  if (historyButton) historyButton.addEventListener('click', () => renderApp(operator ? 'alertas' : 'consumo'));
  document.getElementById('go-goals')?.addEventListener('click', () => renderApp('metas'));
  const alertMonthFilter = document.getElementById('dashboard-alert-month');
  if (alertMonthFilter) alertMonthFilter.addEventListener('change', async () => {
    if (!alertMonthFilter.value) return;
    const previousScrollY = window.scrollY;
    dashboardAlertMonth = alertMonthFilter.value;
    window.sessionStorage.setItem(`dashboardAvisosMes:${currentUser.id_usuario}`, dashboardAlertMonth);
    try {
      await renderDashboard();
      window.requestAnimationFrame(() => window.scrollTo(0, previousScrollY));
    } catch (error) { showGlobalNotice(error.message, 'error'); }
  });
}

function renderAlertHourChart(rows, selectedMonth) {
  const counts = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    count: Number(rows.find((row) => Number(row.hora) === hour)?.quantidade || 0)
  }));
  const total = counts.reduce((sum, item) => sum + item.count, 0);
  const highestCount = Math.max(0, ...counts.map((item) => item.count));
  const scaleMax = Math.max(4, Math.ceil(highestCount / 4) * 4);
  const width = 1008, height = 250, left = 48, right = 18, top = 22, bottom = 46;
  const plotHeight = height - top - bottom;
  const slot = (width - left - right) / 24;

  const grid = Array.from({ length: 5 }, (_, index) => {
    const ratio = index / 4;
    const value = Math.round(scaleMax * ratio);
    const y = top + plotHeight * (1 - ratio);
    return `<g><line x1="${left}" y1="${y.toFixed(1)}" x2="${width - right}" y2="${y.toFixed(1)}" class="chart-grid"/><text x="${left - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="chart-label">${value}</text></g>`;
  }).join('');

  const bars = counts.map((item) => {
    const barHeight = item.count ? Math.max(3, item.count / scaleMax * plotHeight) : 0;
    const x = left + item.hour * slot + slot * .18;
    const barWidth = slot * .64;
    const y = top + plotHeight - barHeight;
    const labelY = item.count ? Math.max(top + 12, y - 7) : top + plotHeight - 8;
    const hourLabel = `${String(item.hour).padStart(2, '0')}h`;
    return `<g><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${barHeight.toFixed(1)}" rx="3" fill="#1689b5"><title>${hourLabel}: ${item.count} alerta(s)</title></rect>${item.count > 0 ? `<text x="${(x + barWidth / 2).toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" class="chart-value-label">${item.count}</text>` : ''}<text x="${(x + barWidth / 2).toFixed(1)}" y="${height - 14}" text-anchor="middle" class="chart-label">${hourLabel}</text></g>`;
  }).join('');

  const topHours = [...counts].filter((item) => item.count > 0).sort((a, b) => b.count - a.count).slice(0, 3);
  const mostFrequent = topHours.map((item) => `${String(item.hour).padStart(2, '0')}h (${item.count})`).join(' · ');
  const summary = total
    ? `<p class="peak-hour-summary"><strong>Horários com mais alertas:</strong> ${escapeHtml(mostFrequent)}</p>`
    : '<p class="peak-hour-summary">Ainda não há alertas registrados neste mês.</p>';
  return `<div class="peak-chart-scroll"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Quantidade de alertas por horário no mês selecionado">${grid}${bars}</svg></div>${summary}`;
}

async function renderEmpresa() {
  const data = await api('/api/empresa');
  const e = data.empresa;
  const admin = currentUser.perfil === 'Admin_Empresa';
  setContent('Empresa', `
    <div class="page-intro"><div><h2>Dados da empresa</h2><p class="muted">Informações gerais da empresa vinculada à sua conta.</p></div><span class="neutral-tag">${escapeHtml(e.status)}</span></div>
    <section class="panel form-panel">
      <div class="form-stack company-details">
        <div class="form-grid"><label>Nome da empresa<input value="${escapeHtml(e.nome_empresa)}" disabled></label><label>CNPJ<input value="${escapeHtml(formatCnpj(e.cnpj))}" disabled></label></div>
        <div class="form-grid"><label>E-mail da empresa<input value="${escapeHtml(e.email_empresa)}" disabled></label><label>Telefone<input value="${escapeHtml(formatPhone(e.telefone || ''))}" disabled></label></div>
        <label>Endereço<input value="${escapeHtml(formatAddress(e) || '—')}" disabled></label>
        ${admin ? '<div class="form-actions"><button class="button primary" type="button" id="edit-company">Editar informações da empresa</button></div>' : '<p class="tiny-note">Somente o perfil Administrador pode alterar os dados da empresa.</p>'}
      </div>
    </section>`);
  if (admin) document.getElementById('edit-company').addEventListener('click', async () => {
    const password = await requestPasswordConfirmation('Editar informações da empresa', 'Confirme sua senha para abrir a edição dos dados empresariais.');
    if (!password) return;
    try {
      const revealed = await api('/api/empresa/revelar', { method: 'POST', body: JSON.stringify({ senha_confirmacao: password }) });
      renderEmpresaEdit(e, revealed.cnpj, password);
    } catch (error) { showGlobalNotice(error.message, 'error'); }
  });
}

function renderEmpresaEdit(company, cnpj, password) {
  setContent('Editar informações da empresa', `
    <div class="page-intro"><div><h2>Editar informações da empresa</h2><p class="muted">Atualize os dados cadastrais. A senha será validada novamente ao salvar.</p></div><button type="button" class="button secondary" id="cancel-company-edit">Voltar</button></div>
    <section class="panel form-panel"><form id="company-edit-form" class="form-stack">
      <label>Nome da empresa<input name="nome_empresa" maxlength="150" value="${escapeHtml(company.nome_empresa)}" required></label>
      <label>CNPJ<input name="cnpj" maxlength="18" value="${escapeHtml(formatCnpj(cnpj))}" required></label>
      <div class="form-grid"><label>E-mail da empresa<input name="email_empresa" type="email" value="${escapeHtml(company.email_empresa)}" required></label><label>Telefone<input name="telefone" inputmode="numeric" maxlength="15" value="${escapeHtml(formatPhone(company.telefone || ''))}" required></label></div>
      ${addressFieldsMarkup(company)}
      <div class="form-actions"><button class="button secondary" type="button" id="cancel-company-edit-secondary">Cancelar</button><button class="button primary" type="submit">Salvar alterações</button></div>
    </form></section>`);
  const form = document.getElementById('company-edit-form');
  form.elements.cnpj.addEventListener('input', () => { form.elements.cnpj.value = formatCnpj(form.elements.cnpj.value); });
  form.elements.telefone.addEventListener('input', () => { form.elements.telefone.value = formatPhone(form.elements.telefone.value); });
  const goBack = () => renderEmpresa();
  document.getElementById('cancel-company-edit').addEventListener('click', goBack);
  document.getElementById('cancel-company-edit-secondary').addEventListener('click', goBack);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(form).entries());
    body.cnpj = String(body.cnpj).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cnpjValido(body.cnpj)) {
      showNotice(form, /^[A-Z0-9]{14}$/.test(body.cnpj)
        ? 'Os dígitos verificadores do CNPJ não conferem.'
        : 'O CNPJ deve conter 14 letras ou números.', 'error');
      form.elements.cnpj.focus();
      return;
    }
    body.telefone = String(body.telefone || '').replace(/\D/g, '');
    body.senha_confirmacao = password;
    try {
      await api('/api/empresa', { method: 'PUT', body: JSON.stringify(body) });
      await renderEmpresa();
      showPageNotice('Dados da empresa salvos com sucesso.', 'success');
    } catch (error) { showNotice(form, error.message, 'error'); }
  });
}

async function renderUnidades() {
  const data = await api('/api/unidades');
  const admin = currentUser.perfil === 'Admin_Empresa';
  const rows = data.unidades.map((unit) => `<tr>
    <td>${escapeHtml(unit.nome_unidade)}</td><td>${escapeHtml(formatAddress(unit) || '—')}</td>
    <td>${escapeHtml(unit.descricao || '—')}</td><td><span class="status-text">${escapeHtml(unit.status)}</span></td>
    ${actionCell(unit.id_unidade, { edit: admin, remove: admin })}
  </tr>`);
  setContent('Unidades', `
    <div class="page-intro"><div><h2>Unidades da empresa</h2><p class="muted">Cada unidade pode ter um ou mais hidrômetros.</p></div></div>
    ${admin ? `<section class="panel form-panel compact-panel"><div class="panel-heading"><div><h2>Adicionar unidade</h2><p>O cadastro fica vinculado automaticamente à sua empresa.</p></div></div>
      <form id="unit-form" class="form-stack">
        <label>Nome da unidade<input name="nome_unidade" maxlength="100" placeholder="Ex.: Filial Norte" required></label>
        ${addressFieldsMarkup()}
        <label>Descrição<input name="descricao" maxlength="255"></label>
        <div class="form-actions"><button class="button primary" type="submit">Cadastrar unidade</button></div>
      </form></section>` : ''}
    <section class="panel content-panel"><div class="panel-heading"><div><h2>Unidades cadastradas</h2><p>${data.unidades.length} unidade(s) disponível(is) para você.</p></div></div>
      ${tableMarkup(['Unidade', 'Endereço', 'Descrição', 'Status', ...(admin ? ['Ações'] : [])], rows, 'Ainda não há unidades cadastradas.', 'table-centered')}
    </section>`);
  const form = document.getElementById('unit-form');
  if (form) form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(form).entries());
    try {
      await api('/api/unidades', { method: 'POST', body: JSON.stringify(body) });
      await renderUnidades();
      showPageNotice('Unidade cadastrada com sucesso.', 'success');
    } catch (error) { showNotice(form, error.message, 'error'); }
  });
  if (admin) bindRecordActions('unidades', async (id) => {
    const unit = data.unidades.find((item) => Number(item.id_unidade) === id);
    if (!unit) return;
    const body = await editRecordForm(`Editar unidade #${id}`, [
      { name: 'nome_unidade', label: 'Nome da unidade', type: 'text', value: unit.nome_unidade, required: true, maxlength: 100 },
      { name: 'logradouro', label: 'Logradouro', type: 'text', value: unit.logradouro || '', maxlength: 120, required: true },
      { name: 'numero', label: 'Número', type: 'text', value: unit.numero || '', maxlength: 20, required: true },
      { name: 'complemento', label: 'Complemento', type: 'text', value: unit.complemento || '', maxlength: 80 },
      { name: 'bairro', label: 'Bairro', type: 'text', value: unit.bairro || '', maxlength: 80, required: true },
      { name: 'cidade', label: 'Cidade', type: 'text', value: unit.cidade || '', maxlength: 80, required: true },
      { name: 'uf', label: 'Estado', type: 'text', value: unit.uf || '', maxlength: 2, pattern: '[A-Za-z]{2}', states: true, required: true },
      { name: 'cep', label: 'CEP', type: 'text', value: formatCep(unit.cep || ''), maxlength: 9, required: true },
      { name: 'descricao', label: 'Descrição', type: 'text', value: unit.descricao || '', maxlength: 255 },
      { name: 'status', label: 'Status', type: 'select', value: unit.status, required: true, options: [
        { value: 'Ativa', label: 'Ativa' }, { value: 'Inativa', label: 'Inativa' }, { value: 'Bloqueada', label: 'Bloqueada' }
      ] }
    ], { requirePassword: true });
    if (!body) return;
    const result = await api(`/api/unidades/${id}`, { method: 'PUT', body: JSON.stringify(body) });
    renderApp('unidades');
    setTimeout(() => showGlobalNotice(result.mensagem, 'success'), 80);
  }, '/api/unidades', { requirePassword: true });
}

async function renderHidrometros() {
  const [meterData, unitData] = await Promise.all([api('/api/hidrometros'), api('/api/unidades')]);
  const admin = currentUser.perfil === 'Admin_Empresa';
  const manager = canManageCases();
  const rows = meterData.hidrometros.map((meter) => `<tr>
    <td><strong>${escapeHtml(meter.nome_hidrometro || meter.numero_serie)}</strong><small>Identificação ${escapeHtml(meter.numero_serie)}</small></td>
    <td>${escapeHtml(meter.nome_unidade)}</td><td>${escapeHtml(formatDateOnly(meter.data_instalacao))}</td>
    <td><span class="status-text ${meter.status === 'Ativo' ? 'is-active' : ''}">${escapeHtml(meter.status)}</span></td>
    ${actionCell(meter.id_hidrometro, { edit: admin, remove: admin })}
  </tr>`);
  const unitOptions = unitData.unidades.map((unit) => `<option value="${Number(unit.id_unidade)}">${escapeHtml(unit.nome_unidade)}</option>`).join('');
  const todayForMeter = localDateInputValue();
  setContent('Hidrômetros', `
    <div class="page-intro"><div><h2>Hidrômetros cadastrados</h2><p class="muted">O hidrômetro mede a água utilizada pela área ou instalação associada à unidade.</p></div></div>
    ${manager ? `<section class="panel form-panel compact-panel"><div class="panel-heading"><div><h2>Adicionar hidrômetro</h2><p>Use um nome fácil de reconhecer, como “Hidrômetro principal” ou “Área de produção”.</p></div></div>
      ${unitData.unidades.length ? `<form id="meter-form" class="form-stack">
        <div class="form-grid"><label>Unidade<select name="id_unidade" required><option value="">Selecione uma unidade</option>${unitOptions}</select></label><label>Nome ou identificação<input name="nome_hidrometro" maxlength="100" required placeholder="Ex.: Hidrômetro principal"></label></div>
        <label class="serial-field-label"><span class="serial-label-row"><span>Número de série</span><span class="serial-label-actions"><button type="button" class="button secondary serial-example-button" data-meter-example>Ver exemplo</button><button type="button" class="help-icon" aria-label="Onde encontrar o número de série" aria-expanded="false" aria-controls="meter-serial-help" aria-describedby="meter-serial-help" data-meter-help>i</button></span></span><span id="meter-serial-help" class="meter-help" hidden>Geralmente fica em uma etiqueta ou no visor do equipamento. Procure Nº, Série, Serial ou S/N.</span><input name="numero_serie" maxlength="12" minlength="12" pattern="[XYZABCDEFGJKWLMNPQRSTU][0-9]{2}[A-HJ-NP-Z]{2}[0-9]{7}" required placeholder="Ex.: Y25ZZ0000001"><span class="field-help">Formato DAAFFNNNNNNN; o próprio código contém as letras de identificação do fabricante. O exemplo é fictício e não representa código homologado.</span></label>
        <div class="form-actions"><button class="button primary" type="submit">Cadastrar hidrômetro</button></div>
      </form>` : '<div class="notice">Cadastre uma unidade antes de adicionar hidrômetros.</div>'}
    </section>` : ''}
    <section class="panel content-panel"><div class="panel-heading"><div><h2>Equipamentos</h2><p>${meterData.hidrometros.length} hidrômetro(s) disponível(is) para você.</p></div></div>
      ${tableMarkup(['Identificação', 'Unidade', 'Data de cadastro', 'Status', ...(admin ? ['Ações'] : [])], rows, 'Ainda não há hidrômetros cadastrados nas unidades acessíveis.', 'equipment-table table-centered')}
    </section>`);
  const form = document.getElementById('meter-form');
  document.querySelector('[data-meter-example]')?.addEventListener('click', (event) => showMeterExampleDialog(event.currentTarget));
  const serialInput = form?.elements.numero_serie;
  if (serialInput) {
    const validateSerial = () => {
      serialInput.value = serialInput.value.toUpperCase();
      const value = serialInput.value;
      const valid = /^[XYZABCDEFGJKWLMNPQRSTU][0-9]{2}[A-HJ-NP-Z]{2}[0-9]{7}$/.test(value) && Number(value.slice(5)) > 0;
      serialInput.setCustomValidity(value && !valid ? 'Informe 12 caracteres no formato DAAFFNNNNNNN, com designação válida, ano, duas letras sem I/O e sequência maior que zero.' : '');
    };
    serialInput.addEventListener('input', validateSerial);
  }
  const helpButton = document.querySelector('[data-meter-help]');
  if (helpButton) {
    const help = document.getElementById(helpButton.getAttribute('aria-controls'));
    let hideTimer = null;
    let touchPointer = false;
    const setHelpVisible = (visible) => {
      if (!help) return;
      help.hidden = !visible;
      helpButton.setAttribute('aria-expanded', String(visible));
    };
    const scheduleHide = () => {
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => {
        if (!helpButton.matches(':focus') && !help.matches(':hover')) setHelpVisible(false);
      }, 120);
    };
    helpButton.addEventListener('pointerdown', (event) => { touchPointer = event.pointerType === 'touch'; });
    helpButton.addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') setHelpVisible(true); });
    helpButton.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse') scheduleHide(); });
    helpButton.addEventListener('focus', () => setHelpVisible(true));
    helpButton.addEventListener('blur', scheduleHide);
    helpButton.addEventListener('click', () => {
      if (!touchPointer) return;
      window.clearTimeout(hideTimer);
      setHelpVisible(help.hidden);
      touchPointer = false;
    });
    help.addEventListener('pointerenter', () => window.clearTimeout(hideTimer));
    help.addEventListener('pointerleave', scheduleHide);
    helpButton.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { setHelpVisible(false); helpButton.blur(); }
    });
  }
  if (form) form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const body = Object.fromEntries(new FormData(form).entries());
    try {
      await api('/api/hidrometros', { method: 'POST', body: JSON.stringify(body) });
      await renderHidrometros();
      showPageNotice('Hidrômetro cadastrado com sucesso.', 'success');
    } catch (error) { showNotice(form, error.message, 'error'); }
  });
  if (admin) bindRecordActions('hidrometros', async (id) => {
    const meter = meterData.hidrometros.find((item) => Number(item.id_hidrometro) === id);
    if (!meter) return;
    const body = await editRecordForm(`Editar hidrômetro #${id}`, [
      { name: 'id_unidade', label: 'Unidade', type: 'select', value: meter.id_unidade, number: true, required: true, options: unitData.unidades.map((unit) => ({ value: unit.id_unidade, label: unit.nome_unidade })) },
      { name: 'nome_hidrometro', label: 'Nome ou identificação', type: 'text', value: meter.nome_hidrometro || '', required: true, maxlength: 100 },
      { name: 'status', label: 'Status', type: 'select', value: meter.status, required: true, options: [
        { value: 'Ativo', label: 'Ativo' }, { value: 'Inativo', label: 'Inativo' }, { value: 'Falha', label: 'Falha' }, { value: 'Manutencao', label: 'Manutenção' }
      ] }
    ]);
    if (!body) return;
    const result = await api(`/api/hidrometros/${id}`, { method: 'PUT', body: JSON.stringify(body) });
    renderApp('hidrometros');
    setTimeout(() => showGlobalNotice(result.mensagem, 'success'), 80);
  }, '/api/hidrometros');
}

async function renderUsuarios() {
  if (currentUser.perfil === 'Gestor') {
    const { usuarios = [] } = await api('/api/usuarios');
    const rows = usuarios.map((user) => `<tr><td><strong>${escapeHtml(user.nome)}</strong></td><td>${escapeHtml(profileLabel(user.perfil))}</td><td>${escapeHtml(user.unidades || 'Nenhuma unidade compartilhada')}</td><td><span class="status-text ${user.status === 'Ativo' ? 'is-active' : ''}">${escapeHtml(user.status)}</span></td></tr>`);
    setContent('Usuários', `<div class="page-intro"><div><h2>Usuários das unidades compartilhadas</h2><p class="muted">Consulta somente leitura de pessoas vinculadas às mesmas unidades que você.</p></div></div><section class="panel content-panel"><div class="panel-heading"><div><h2>Usuários acessíveis</h2><p>São exibidos somente vínculos em unidades compartilhadas.</p></div></div>${tableMarkup(['Usuário', 'Perfil', 'Unidades compartilhadas', 'Status'], rows, 'Não há outros usuários vinculados às suas unidades.')}</section>`);
    return;
  }
  if (currentUser.perfil !== 'Admin_Empresa') return renderApp('dashboard');
  const [userData, unitData] = await Promise.all([api('/api/usuarios'), api('/api/unidades')]);
  const rows = userData.usuarios.map((user) => `<tr>
    <td><strong>${escapeHtml(user.nome)}</strong><small>${escapeHtml(maskEmail(user.email))}</small></td>
    <td>${escapeHtml(profileLabel(user.perfil))}</td>
    <td>${escapeHtml(user.unidades || 'Nenhuma')}</td>
    <td><span class="status-text ${user.status === 'Ativo' ? 'is-active' : ''}">${escapeHtml(user.status)}</span></td>
    ${actionCell(user.id_usuario, { edit: true, remove: Number(user.id_usuario) !== Number(currentUser.id_usuario) })}
  </tr>`);
  const unitChoices = unitData.unidades.map((unit) => `<label class="check-option"><input type="checkbox" name="unidades" value="${Number(unit.id_unidade)}"><span>${escapeHtml(unit.nome_unidade)}</span></label>`).join('');
  setContent('Usuários', `
    <div class="page-intro"><div><h2>Usuários e permissões</h2><p class="muted">Somente o administrador pode criar contas e escolher seus perfis.</p></div><span class="neutral-tag">Acesso restrito</span></div>
    <section class="panel form-panel"><div class="panel-heading"><div><h2>Adicionar usuário</h2><p>O usuário receberá acesso apenas às unidades selecionadas.</p></div></div>
      ${unitData.unidades.length ? `<form id="user-form" class="form-stack">
        <div class="form-grid"><label>Nome completo<input name="nome" data-person-name="true" maxlength="150" required autocomplete="name"><span class="field-help">Use somente letras e espaços, sem números ou símbolos.</span></label><label>E-mail<input name="email" type="email" maxlength="200" required></label></div>
        <div class="form-grid"><label>Senha inicial<input name="senha" type="password" minlength="8" autocomplete="new-password" required><span class="field-help">Mínimo de 8 caracteres.</span></label>
          <label>Perfil<select name="perfil" required><option value="Operador">Operador</option><option value="Gestor">Gestor</option><option value="Admin_Empresa">Administrador</option></select></label></div>
        <fieldset class="unit-picker"><legend>Unidades permitidas</legend><label class="check-option select-all-units"><input type="checkbox" id="select-all-units"><span><strong>Selecionar todas as unidades</strong></span></label><div class="check-grid">${unitChoices}</div><p class="field-help">Você pode liberar o acesso a todas as unidades ou escolher apenas algumas. Unidades criadas depois precisarão ser associadas ao usuário, exceto para administradores.</p></fieldset>
        <div class="form-actions"><button class="button primary" type="submit">Cadastrar usuário</button></div>
      </form>` : '<div class="notice">Cadastre uma unidade antes de adicionar usuários.</div>'}
    </section>
    <section class="panel content-panel"><div class="panel-heading"><div><h2>Usuários cadastrados</h2><p>Contas vinculadas à sua empresa.</p></div></div>
      ${tableMarkup(['Usuário', 'Perfil', 'Unidades permitidas', 'Status', 'Ações'], rows, 'Ainda não há usuários cadastrados.', 'table-centered')}
    </section>`);
  const form = document.getElementById('user-form');
  const selectAll = document.getElementById('select-all-units');
  const newUserName = form?.elements.nome;
  if (newUserName) newUserName.addEventListener('input', () => { newUserName.value = newUserName.value.replace(/[^\p{L} ]/gu, '').replace(/ {2,}/g, ' ').normalize('NFC'); });
  if (selectAll && form) selectAll.addEventListener('change', () => {
    form.querySelectorAll('input[name="unidades"]').forEach((checkbox) => { checkbox.checked = selectAll.checked; });
  });
  if (form) form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(form).entries());
    body.unidades = [...form.querySelectorAll('input[name="unidades"]:checked')].map((input) => Number(input.value));
    try {
      await api('/api/usuarios', { method: 'POST', body: JSON.stringify(body) });
      await renderUsuarios();
      showPageNotice('Usuário cadastrado com sucesso.', 'success');
    } catch (error) { showNotice(form, error.message, 'error'); }
  });
  bindRecordActions('usuarios', async (id) => {
    const user = userData.usuarios.find((item) => Number(item.id_usuario) === id);
    if (!user) return;
    const currentIds = String(user.unidade_ids || (user.perfil === 'Admin_Empresa' ? unitData.unidades.map((unit) => unit.id_unidade).join(',') : '')).split(',').filter(Boolean).map(Number);
    const body = await editRecordForm(`Editar usuário #${id}`, [
      { name: 'nome', label: 'Nome', type: 'text', value: user.nome, required: true, maxlength: 150, personName: true },
      { name: 'email', label: 'E-mail', type: 'email', value: user.email, required: true, maxlength: 200 },
      { name: 'perfil', label: 'Perfil', type: 'select', value: user.perfil, required: true, options: [
        { value: 'Admin_Empresa', label: 'Administrador' }, { value: 'Gestor', label: 'Gestor' }, { value: 'Operador', label: 'Operador' }
      ] },
      { name: 'status', label: 'Status', type: 'select', value: user.status, required: true, options: [
        { value: 'Ativo', label: 'Ativo' }, { value: 'Inativo', label: 'Inativo' }, { value: 'Bloqueado', label: 'Bloqueado' }
      ] },
      { name: 'senha', label: 'Nova senha (deixe vazio para manter a atual)', type: 'password', value: '', maxlength: 200 },
      { name: 'unidades', label: 'Unidades permitidas', type: 'multiselect', value: currentIds, number: true, required: true, options: unitData.unidades.map((unit) => ({ value: unit.id_unidade, label: unit.nome_unidade })) }
    ], { requirePassword: true });
    if (!body) return;
    body.unidades = body.unidades || [];
    const result = await api(`/api/usuarios/${id}`, { method: 'PUT', body: JSON.stringify(body) });
    renderApp('usuarios');
    setTimeout(() => showGlobalNotice(result.mensagem, 'success'), 80);
  }, '/api/usuarios', { requirePassword: true });
}

async function renderConsumo() {
  if (canManageCases()) await syncSimulationState();
  if (consumptionRefreshTimer) { window.clearInterval(consumptionRefreshTimer); consumptionRefreshTimer = null; }
  const unitsData = await api('/api/unidades');
  const units = unitsData.unidades;
  const canSimulate = canManageCases();
  if (!units.length) { setContent('Consumo de água', '<div class="notice">Você ainda não tem unidades associadas.</div>'); return; }

  const unitStorageKey = `consumoUnidades:${currentUser.id_usuario}`;
  const monthStorageKey = `consumoMes:${currentUser.id_usuario}`;
  let storedIds = [];
  try {
    storedIds = JSON.parse(window.sessionStorage.getItem(unitStorageKey) || '[]').map(Number);
    consumptionSelectedMonth = window.sessionStorage.getItem(monthStorageKey) || getCurrentMonthValue();
  } catch (_) { consumptionSelectedMonth = getCurrentMonthValue(); }
  if (!/^\d{4}-\d{2}$/.test(consumptionSelectedMonth)) consumptionSelectedMonth = getCurrentMonthValue();
  if (consumptionSelectedMonth > getCurrentMonthValue()) consumptionSelectedMonth = getCurrentMonthValue();
  consumptionSelectedUnitIds = storedIds.filter((id) => units.some((unit) => Number(unit.id_unidade) === id));
  if (!consumptionSelectedUnitIds.length) consumptionSelectedUnitIds = [Number(units[0].id_unidade)];
  consumptionUnitId = consumptionSelectedUnitIds[0];
  window.sessionStorage.setItem(unitStorageKey, JSON.stringify(consumptionSelectedUnitIds));
  window.sessionStorage.setItem(monthStorageKey, consumptionSelectedMonth);

  const [dashboards, historyData] = await Promise.all([
    loadSelectedConsumption(consumptionSelectedUnitIds, consumptionSelectedMonth),
    loadConsumptionHistory(consumptionSelectedUnitIds, consumptionSelectedMonth)
  ]);
  const chartData = buildConsumptionComparison(units, consumptionSelectedUnitIds, dashboards);
  const records = mergeConsumptionRecords(dashboards);
  const unitButtons = units.map((unit) => {
    const id = Number(unit.id_unidade);
    const active = consumptionSelectedUnitIds.includes(id);
    return `<button type="button" class="unit-tab ${active ? 'active' : ''}" data-unit-toggle="${id}" aria-pressed="${active}">${escapeHtml(unit.nome_unidade)}</button>`;
  }).join('');
  const rows = records.map((row) => `<tr><td>${escapeHtml(row.nome_unidade || '—')}</td><td>${escapeHtml(row.numero_serie)}</td><td>${formatDateTimeDisplay(row.data_hora_leitura)}</td><td>${formatConsumption(row.consumo_periodo_m3)}</td><td>${formatConsumption(row.leitura_total_m3)}</td></tr>`);
  const totalSelected = chartData.reduce((sum, item) => sum + item.consumo, 0);
  setContent('Consumo de água', `
    <div class="page-intro consumption-intro"><div><h2>Consumo e comparação mensal</h2><p class="muted">Escolha as unidades e o mês para consultar o consumo, a meta e a evolução ao longo dos últimos seis meses.</p></div>
      ${canSimulate ? `<div class="simulation-controls"><button id="simulate-consumption" class="button primary" aria-pressed="${simulationActive}" ${currentUser.perfil === 'Gestor' && !consumptionSelectedUnitIds.length ? 'disabled' : ''}>${simulationActive ? 'Ⅱ Pausar simulação' : '▶ Iniciar simulação'}</button><button id="simulation-speed" class="button secondary" type="button">${simulationAccelerated ? '⚡ Leitura Acelerada' : 'Acelerar leituras ×5'}</button></div>` : ''}
    </div>
    <section class="panel form-panel compact-panel month-selector-panel consumption-month-panel">
      <div class="form-grid"><label>Mês para consulta<input type="month" id="consumption-month-filter" value="${escapeHtml(consumptionSelectedMonth)}" max="${escapeHtml(getCurrentMonthValue())}" required></label>
        <div class="month-summary">O consumo representa a soma das unidades selecionadas. Gráfico por unidade e meta do mês escolhido: <strong>${escapeHtml(monthName(consumptionSelectedMonth))}</strong>.</div>
      </div>
    </section>
    <div class="unit-tabs" aria-label="Selecionar unidades">${unitButtons}</div>
    <section class="panel consumption-dashboard">
      <div class="panel-heading"><div><h2>Consumo por unidade em ${escapeHtml(monthName(consumptionSelectedMonth))}</h2><p>${consumptionSelectedUnitIds.length} unidade(s) selecionada(s); total combinado abaixo</p></div><div class="consumption-total"><strong>${formatConsumption(totalSelected)}</strong><small>Consumo somado das unidades selecionadas</small></div></div>
      <div class="unit-switch" role="group" aria-label="Unidade de apresentação"><span>Exibir em</span><button type="button" data-consumption-unit="m3" aria-pressed="${consumptionUnit === 'm3'}" class="${consumptionUnit === 'm3' ? 'active' : ''}">m³</button><button type="button" data-consumption-unit="L" aria-pressed="${consumptionUnit === 'L'}" class="${consumptionUnit === 'L' ? 'active' : ''}">Litros (L)</button><small>1 m³ = 1.000 L. Os dados permanecem armazenados em m³.</small></div>
      <div data-unit-consumption-chart>${renderMultiUnitBarChart(chartData)}</div>
      <div class="goal-warnings">${renderSelectedGoalWarnings(chartData)}</div>
    </section>
    <section class="panel content-panel monthly-history-panel"><div class="panel-heading"><div><h2>Comparativo dos últimos seis meses</h2><p>Consumo somado das unidades selecionadas, incluindo o mês escolhido e os cinco anteriores.</p></div></div>
      <div class="monthly-history-chart">${renderMonthlyTrendChart(historyData.historico || [], consumptionSelectedUnitIds, consumptionSelectedMonth)}</div>
    </section>
    ${canSimulate ? `<div class="info-strip"><span class="info-symbol">↻</span><div><strong>Simulação contínua</strong><p>${currentUser.perfil === 'Gestor' ? 'Gera leituras somente para as unidades selecionadas às quais você tem acesso.' : 'Gera leituras fictícias para os hidrômetros ativos da empresa.'} Você pode iniciar e pausar a geração quando precisar demonstrar o funcionamento.</p></div></div>` : ''}
    <section class="panel content-panel reading-history-panel"><div class="panel-heading"><div><h2>Histórico de leituras</h2><p>${records.length} de até 50 registros das unidades selecionadas.</p></div></div>
      ${tableMarkup(['Unidade', 'Hidrômetro', 'Data e hora', 'Consumo no intervalo', 'Leitura total do hidrômetro'], rows, 'Ainda não há leituras nas unidades selecionadas.', 'reading-history-table table-centered')}
    </section>`);
  watchConsumptionGoalGaps(document.querySelector('[data-unit-consumption-chart]'));
  bindMonthlyTrendInteractions(historyData.historico || []);

  document.querySelectorAll('[data-consumption-unit]').forEach((button) => button.addEventListener('click', () => {
    consumptionUnit = button.dataset.consumptionUnit;
    try { window.localStorage.setItem('aqualyse-consumption-unit', consumptionUnit); } catch (_) {}
    renderApp('consumo');
  }));

  document.querySelectorAll('[data-unit-toggle]').forEach((button) => button.addEventListener('click', async () => {
    const id = Number(button.dataset.unitToggle);
    const previousScrollY = window.scrollY;
    const previousTabsScrollLeft = document.querySelector('.unit-tabs')?.scrollLeft || 0;
    const previousBarScrollLeft = document.querySelector('.bar-chart-scroll')?.scrollLeft || 0;
    const previousTrendScrollLeft = document.querySelector('.monthly-trend-scroll')?.scrollLeft || 0;
    if (consumptionSelectedUnitIds.includes(id)) consumptionSelectedUnitIds = consumptionSelectedUnitIds.filter((item) => item !== id);
    else consumptionSelectedUnitIds = [...consumptionSelectedUnitIds, id];
    window.sessionStorage.setItem(unitStorageKey, JSON.stringify(consumptionSelectedUnitIds));
    await renderConsumo();
    window.requestAnimationFrame(() => {
      window.scrollTo(0, previousScrollY);
      const tabs = document.querySelector('.unit-tabs');
      if (tabs) tabs.scrollLeft = previousTabsScrollLeft;
      const barChart = document.querySelector('.bar-chart-scroll');
      if (barChart) barChart.scrollLeft = previousBarScrollLeft;
      const trendChart = document.querySelector('.monthly-trend-scroll');
      if (trendChart) trendChart.scrollLeft = previousTrendScrollLeft;
    });
  }));
  const monthFilter = document.getElementById('consumption-month-filter');
  if (monthFilter) monthFilter.addEventListener('change', async () => {
    if (!monthFilter.value) return;
    if (monthFilter.value > getCurrentMonthValue()) { monthFilter.value = getCurrentMonthValue(); showGlobalNotice('Não é possível selecionar meses futuros.', 'error'); return; }
    const previousScrollY = window.scrollY;
    consumptionSelectedMonth = monthFilter.value;
    window.sessionStorage.setItem(monthStorageKey, consumptionSelectedMonth);
    await renderConsumo();
    window.requestAnimationFrame(() => window.scrollTo(0, previousScrollY));
  });
  const simulate = document.getElementById('simulate-consumption');
  if (simulate) simulate.addEventListener('click', toggleContinuousSimulation);
  const speed = document.getElementById('simulation-speed');
  if (speed) speed.addEventListener('click', async () => {
    const nextSpeed = !simulationAccelerated;
    try {
      const payload = { ativo: simulationActive, acelerado: nextSpeed };
      if (currentUser?.perfil === 'Gestor') payload.unidades = [...consumptionSelectedUnitIds];
      const result = await api('/api/simulador/estado', { method: 'POST', body: JSON.stringify(payload) });
      simulationAccelerated = Boolean(result.estado?.acelerado);
      speed.textContent = simulationAccelerated ? '⚡ Leitura Acelerada' : 'Acelerar leituras ×5';
    } catch (error) { showGlobalNotice(error.message, 'error'); }
  });
  bindGoalShortcuts(document);
  consumptionRefreshTimer = window.setInterval(async () => {
    if (currentPage === 'consumo') {
      try { await refreshConsumptionComparison(); } catch (_) {}
    }
  }, 5000);
}

async function loadConsumptionHistory(unitIds, month) {
  if (!unitIds.length) return { historico: [] };
  return api(`/api/consumo/historico?unidades=${encodeURIComponent(unitIds.join(','))}&mes=${encodeURIComponent(month)}`);
}

function renderMonthlyTrendChart(rows, selectedIds, selectedMonth) {
  if (!selectedIds.length) return '<div class="chart-empty">Selecione uma unidade para visualizar o histórico.</div>';
  const [year, month] = selectedMonth.split('-').map(Number);
  const months = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(year, month - 1 - (5 - index), 1);
    return {
      key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`,
      label: date.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', ''),
      year: String(date.getFullYear())
    };
  });
  const totals = new Map(months.map((item) => [item.key, 0]));
  rows.forEach((row) => {
    if (totals.has(row.mes)) totals.set(row.mes, totals.get(row.mes) + Number(row.consumo || 0));
  });
  const factor = consumptionUnit === 'L' ? 1000 : 1;
  const unitLabel = consumptionUnit === 'L' ? 'L' : 'm³';
  const values = months.map((item) => (totals.get(item.key) || 0) * factor);
  const rawMaximum = Math.max(0, ...values);
  const baseInterval = 500 * factor;
  let interval = baseInterval;
  while (rawMaximum > 0 && Math.ceil(rawMaximum / interval) > 5) interval *= 2;
  const max = Math.max(baseInterval * 3, Math.ceil(rawMaximum / interval) * interval);
  const width = 840, height = 300, left = 104, right = 24, top = 22, bottom = 58;
  const plotWidth = width - left - right, plotHeight = height - top - bottom;
  const slot = plotWidth / months.length, barWidth = Math.min(76, slot * .5);
  const grid = Array.from({ length: Math.round(max / interval) + 1 }, (_, index) => {
    const value = index * interval;
    const y = top + (1 - value / max) * plotHeight;
    return `<line x1="${left}" y1="${y}" x2="${width-right}" y2="${y}" class="chart-grid"/><text x="${left-10}" y="${y+4}" text-anchor="end" class="chart-label">${formatNumber(value, 0)}</text>`;
  }).join('');
  const bars = months.map((item, index) => {
    const value = values[index];
    const center = left + slot * (index + .5);
    const barHeight = value > 0 ? Math.max(2, value / max * plotHeight) : 0;
    const y = top + plotHeight - barHeight;
    return `<g class="monthly-trend-column" data-month-detail="${item.key}" role="button" tabindex="0" aria-label="Ver consumo diário e avisos de ${escapeHtml(item.label)} de ${item.year}: ${formatNumber(value)} ${unitLabel}">
      <rect class="monthly-trend-hit-area" x="${(center-slot/2).toFixed(1)}" y="${top}" width="${slot.toFixed(1)}" height="${plotHeight+bottom}" rx="5"></rect>
      <rect class="monthly-trend-bar" x="${(center-barWidth/2).toFixed(1)}" y="${y.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${barHeight.toFixed(1)}" rx="6"><title>${escapeHtml(item.label)} de ${item.year}: ${formatNumber(value)} ${unitLabel}. Clique para ver o detalhamento.</title></rect>
      <text x="${center.toFixed(1)}" y="${height-30}" text-anchor="middle" class="chart-label">${escapeHtml(item.label)}</text>
      <text x="${center.toFixed(1)}" y="${height-14}" text-anchor="middle" class="chart-axis-title">${item.year}</text>
      <text x="${center.toFixed(1)}" y="${Math.max(top+15,y-10).toFixed(1)}" text-anchor="middle" class="chart-value-label monthly-value-label">${formatNumber(value, 1)}</text>
    </g>`;
  }).join('');
  return `<div class="monthly-trend-wrap"><div class="chart-legend"><span><i class="chart-legend-dot" style="background:#1689b5"></i>Consumo total das unidades</span></div><div class="monthly-trend-scroll"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Consumo total das unidades selecionadas nos últimos seis meses">${grid}${bars}</svg></div></div>`;
}

function bindMonthlyTrendInteractions(rows) {
  document.querySelectorAll('[data-month-detail]').forEach((column) => {
    const open = () => showDailyConsumptionDetails(column.dataset.monthDetail, rows, column);
    column.addEventListener('click', open);
    column.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        open();
      }
    });
  });
}

function renderDailyConsumptionChart(values, monthKey) {
  if (!values.length || values.every((item) => item.consumo <= 0)) {
    return '<div class="chart-empty">Ainda não há leituras diárias registradas neste mês.</div>';
  }
  const factor = consumptionUnit === 'L' ? 1000 : 1;
  const unitLabel = consumptionUnit === 'L' ? 'L' : 'm³';
  const shown = values.map((item) => item.consumo * factor);
  const highest = Math.max(...shown);
  const { maximum, interval } = calculateConsumptionAxis(highest, factor);
  const decimals = consumptionUnit === 'm3' && interval < 1 ? 2 : 0;
  const width = 1040, height = 330, left = 72, right = 22, top = 24, bottom = 50;
  const plotWidth = width - left - right, plotHeight = height - top - bottom;
  const slot = plotWidth / values.length, barWidth = Math.max(3, Math.min(18, slot * .64));
  const grid = Array.from({ length: Math.round(maximum / interval) + 1 }, (_, index) => {
    const value = index * interval;
    const y = top + (1 - value / maximum) * plotHeight;
    return `<line x1="${left}" y1="${y}" x2="${width - right}" y2="${y}" class="chart-grid"/><text x="${left - 9}" y="${y + 4}" text-anchor="end" class="chart-label">${formatNumber(value, decimals)}</text>`;
  }).join('');
  const bars = values.map((item, index) => {
    const value = shown[index];
    const barHeight = value > 0 ? Math.max(2, value / maximum * plotHeight) : 0;
    const center = left + slot * (index + .5);
    const y = top + plotHeight - barHeight;
    const day = Number(item.dia.slice(-2));
    const label = new Date(Number(monthKey.slice(0, 4)), Number(monthKey.slice(5, 7)) - 1, day)
      .toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '');
    return `<g><rect class="daily-consumption-bar" x="${(center - barWidth/2).toFixed(1)}" y="${y.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${barHeight.toFixed(1)}" rx="3"><title>${escapeHtml(label)}: ${formatNumber(value, 2)} ${unitLabel}</title></rect>${(day === 1 || day % 5 === 0 || day === values.length) ? `<text x="${center.toFixed(1)}" y="${height - 20}" text-anchor="middle" class="chart-label">${day}</text>` : ''}</g>`;
  }).join('');
  return `<div class="daily-chart-scroll"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Consumo em cada dia de ${escapeHtml(monthName(monthKey))}; passe sobre uma coluna para ver o valor">${grid}${bars}<text x="${left}" y="${height - 3}" class="chart-axis-title">Dia do mês (${unitLabel})</text></svg></div>`;
}

function assessMonthlyAnomaly(monthKey, dailyValues, historyRows) {
  const totals = new Map();
  historyRows.forEach((row) => totals.set(row.mes, (totals.get(row.mes) || 0) + Number(row.consumo || 0)));
  const currentTotal = dailyValues.reduce((sum, item) => sum + item.consumo, 0);
  const previousMonths = [...totals.entries()].filter(([month, value]) => month < monthKey && value > 0).map(([, value]) => value);
  const previousAverage = previousMonths.length ? previousMonths.reduce((sum, value) => sum + value, 0) / previousMonths.length : 0;
  const dailyBase = dailyValues.map((item) => item.consumo).filter((value) => value > 0).sort((a, b) => a - b);
  const dailyMedian = dailyBase.length
    ? (dailyBase.length % 2 ? dailyBase[(dailyBase.length - 1) / 2] : (dailyBase[dailyBase.length / 2 - 1] + dailyBase[dailyBase.length / 2]) / 2)
    : 0;
  const peakDay = dailyValues.reduce((best, item) => item.consumo > best.consumo ? item : best, { dia: '', consumo: 0 });
  const monthlySpike = previousMonths.length >= 2 && currentTotal > previousAverage * 1.5;
  const dailySpike = dailyMedian > 0 && peakDay.consumo > dailyMedian * 2;
  return { currentTotal, previousAverage, previousCount: previousMonths.length, peakDay, dailyMedian, isAnomalous: monthlySpike || dailySpike, monthlySpike, dailySpike };
}

function saveAlertFilters() {
  if (!currentUser) return;
  try {
    window.sessionStorage.setItem(`aqualyse-alert-filters:${currentUser.id_usuario}`, JSON.stringify({
      month: alertFilterMonth, year: alertFilterYear, status: alertStatusFilter, level: alertLevelFilter
    }));
  } catch (_) {}
}

function restoreAlertFilters() {
  if (!currentUser) return;
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(`aqualyse-alert-filters:${currentUser.id_usuario}`) || '{}');
    alertFilterMonth = /^\d{2}$/.test(saved.month) ? saved.month : '';
    alertFilterYear = /^\d{4}$/.test(saved.year) ? saved.year : '';
    alertStatusFilter = ['pending', 'history', 'all'].includes(saved.status) ? saved.status : 'pending';
    alertLevelFilter = ['Baixo', 'Medio', 'Alto', 'Critico'].includes(saved.level) ? saved.level : '';
  } catch (_) {
    alertFilterMonth = '';
    alertFilterYear = '';
    alertStatusFilter = 'pending';
    alertLevelFilter = '';
  }
}

function showDailyConsumptionDetails(monthKey, historyRows, returnFocusTo) {
  const selectedIds = [...consumptionSelectedUnitIds];
  const backdrop = document.createElement('div');
  backdrop.className = 'edit-dialog-backdrop monthly-detail-backdrop';
  backdrop.innerHTML = `<section class="edit-dialog monthly-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="monthly-detail-title" tabindex="-1">
    <div class="edit-dialog-heading"><div><p class="eyebrow">CONSUMO DO MÊS</p><h2 id="monthly-detail-title">${escapeHtml(monthName(monthKey))}</h2><p>Consumo diário, alertas e sinais que merecem uma verificação.</p></div><button type="button" class="edit-dialog-close" aria-label="Fechar detalhamento">×</button></div>
    <div class="monthly-detail-loading" role="status">Carregando leituras e alertas...</div>
  </section>`;
  document.body.appendChild(backdrop);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    document.removeEventListener('keydown', onKeydown);
    returnFocusTo?.focus();
  };
  const onKeydown = (event) => { if (event.key === 'Escape') close(); };
  backdrop.querySelector('.edit-dialog-close').addEventListener('click', close);
  backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(); });
  document.addEventListener('keydown', onKeydown);
  backdrop.querySelector('.monthly-detail-dialog').focus();

  Promise.all([loadSelectedConsumption(selectedIds, monthKey), api('/api/alertas')]).then(([dashboards, alertData]) => {
    if (closed) return;
    const dayTotals = new Map();
    dashboards.forEach((dashboard) => (dashboard.serie || []).forEach((row) => {
      const key = String(row.dia || '').slice(0, 10);
      if (key) dayTotals.set(key, (dayTotals.get(key) || 0) + Number(row.consumo || 0));
    }));
    const [year, month] = monthKey.split('-').map(Number);
    const daysInMonth = new Date(year, month, 0).getDate();
    const dailyValues = Array.from({ length: daysInMonth }, (_, index) => {
      const day = String(index + 1).padStart(2, '0');
      const key = `${monthKey}-${day}`;
      return { dia: key, consumo: dayTotals.get(key) || 0 };
    });
    const summary = assessMonthlyAnomaly(monthKey, dailyValues, historyRows || []);
    const scopedAlerts = (alertData.alertas || []).filter((row) =>
      selectedIds.includes(Number(row.id_unidade)) && String(row.data_hora || '').slice(0, 7) === monthKey
    );
    const alertCards = scopedAlerts.map((row) => `<article class="monthly-alert-item">
      <span class="monthly-alert-level">${escapeHtml(row.nivel)}</span><div><strong>${escapeHtml(row.tipo_alerta)}</strong><small>${escapeHtml(row.nome_unidade)} · ${escapeHtml(formatDateTimeDisplay(row.data_hora))}</small>
      <p>${escapeHtml(String(row.descricao || '').split(/[.!?](?:\s|$)/)[0] || 'Confira os detalhes do alerta na lista.')}</p></div>
    </article>`).join('');
    const anomalyMarkup = summary.isAnomalous ? `<section class="monthly-anomaly"><div><span aria-hidden="true">⚠</span><div><h3>O consumo ficou acima do padrão recente</h3><p>${summary.monthlySpike ? `O total do mês é ${formatNumber(summary.currentTotal / summary.previousAverage, 1)} vezes a média dos ${summary.previousCount} meses anteriores com registros.` : ''}${summary.monthlySpike && summary.dailySpike ? ' ' : ''}${summary.dailySpike ? `O dia ${Number(summary.peakDay.dia.slice(-2))} teve um valor bem acima da mediana diária deste mês.` : ''}</p></div></div>
      <strong>Algumas causas possíveis para investigar</strong><ul><li>Mais uso de água por produção, limpeza, irrigação ou maior movimento.</li><li>Vazamento em torneira, descarga, tubulação ou equipamento.</li><li>Equipamento com defeito ou fora do horário habitual.</li><li>Diferença na leitura ou no intervalo entre registros.</li></ul><small>Essas possibilidades não confirmam um vazamento. Compare as leituras e faça uma inspeção segura.</small></section>`
      : `<section class="monthly-anomaly is-normal"><span aria-hidden="true">✓</span><div><h3>Não apareceu uma variação muito fora do padrão neste comparativo</h3><p>Variações de uso podem acontecer. Continue acompanhando os próximos registros.</p></div></section>`;
    const content = backdrop.querySelector('.monthly-detail-dialog');
    content.querySelector('.monthly-detail-loading')?.remove();
    const dailyTotal = summary.currentTotal;
    content.insertAdjacentHTML('beforeend', `<div class="monthly-detail-summary"><strong>${formatConsumption(dailyTotal)}</strong><span>total registrado em ${daysInMonth} dias</span><small>Unidades: ${dashboards.map((item) => escapeHtml(item.unidade.nome_unidade)).join(', ')}</small></div>
      <div class="monthly-detail-layout">
        <section class="monthly-detail-chart panel"><div class="panel-heading"><div><h3>Consumo por dia</h3><p>Colunas mostram o total das unidades selecionadas em cada dia.</p></div></div>${renderDailyConsumptionChart(dailyValues, monthKey)}</section>
        <aside class="monthly-detail-alerts panel"><div class="panel-heading"><div><h3>Avisos do mês</h3><p>${scopedAlerts.length} aviso(s) para as unidades escolhidas.</p></div></div>
          ${alertCards ? `<div class="monthly-alert-list">${alertCards}</div>` : '<div class="empty-state">Não há avisos neste mês para as unidades escolhidas.</div>'}
          <button type="button" class="button secondary monthly-open-alerts">Ver avisos na aba Alertas</button>
        </aside>
      </div>${anomalyMarkup}`);
    content.querySelector('.monthly-open-alerts')?.addEventListener('click', () => {
      alertFilterMonth = monthKey.slice(5, 7);
      alertFilterYear = monthKey.slice(0, 4);
      alertStatusFilter = 'all';
      saveAlertFilters();
      close();
      renderApp('alertas');
    });
  }).catch((error) => {
    if (closed) return;
    const loading = backdrop.querySelector('.monthly-detail-loading');
    if (loading) loading.innerHTML = `Não foi possível carregar o detalhamento: ${escapeHtml(error.message)}`;
  });
}

async function loadSelectedConsumption(unitIds, month = consumptionSelectedMonth || getCurrentMonthValue()) {
  return Promise.all(unitIds.map(async (id) => {
    const data = await api(`/api/consumo/dashboard?id_unidade=${Number(id)}&mes=${encodeURIComponent(month)}`);
    return { ...data, unidade: data.unidade || { id_unidade: id, nome_unidade: `Unidade ${id}` } };
  }));
}

function buildConsumptionComparison(units, selectedIds, dashboards) {
  return selectedIds.map((id) => {
    const data = dashboards.find((item) => Number(item.unidade.id_unidade) === Number(id));
    const unit = units.find((item) => Number(item.id_unidade) === Number(id));
    return {
      id: Number(id),
      nome: unit?.nome_unidade || data?.unidade?.nome_unidade || `Unidade ${id}`,
      consumo: Number(data?.consumoMes || 0),
      meta: data?.meta ? Number(data.meta.limite_consumo_m3) : null
    };
  });
}

function mergeConsumptionRecords(dashboards) {
  return dashboards.flatMap((data) => (data.registros || []).map((row) => ({
    ...row,
    nome_unidade: data.unidade?.nome_unidade || row.nome_unidade || '—'
  }))).sort((a, b) => new Date(b.data_hora_leitura) - new Date(a.data_hora_leitura)).slice(0, 50);
}

function bindGoalShortcuts(root = document) {
  root.querySelectorAll('[data-goal-shortcut]').forEach((button) => {
    button.addEventListener('click', () => renderApp('metas'));
  });
}

function renderSelectedGoalWarnings(chartData) {
  const missing = chartData.filter((item) => item.meta === null);
  if (!missing.length) return '';
  return missing.map((item) => `<div class="notice goal-warning">A unidade <strong>${escapeHtml(item.nome)}</strong> não possui meta ativa para este mês. ${canManageCases() ? `<button class="text-button" data-goal-shortcut="${item.id}">Cadastrar meta mensal →</button>` : 'Peça a um Gestor ou Administrador para cadastrar uma meta.'}</div>`).join('');
}

function calculateConsumptionAxis(highest, factor) {
  const initialInterval = 0.5 * factor;
  const initialMaximum = initialInterval * 3;
  if (highest <= initialMaximum) return { maximum: initialMaximum, interval: initialInterval };

  const targetInterval = highest / 6;
  const power = 10 ** Math.floor(Math.log10(targetInterval));
  const normalized = targetInterval / power;
  const niceStep = [1, 2, 2.5, 5, 10].find((step) => step >= normalized) || 10;
  const interval = niceStep * power;
  const maximum = Math.ceil(highest / interval - 1e-10) * interval;
  return { maximum, interval };
}

function renderMultiUnitBarChart(items) {
  if (!items.length) return '<div class="consumption-chart chart-empty">Selecione pelo menos uma unidade para visualizar o comparativo.</div>';
  const width = 1040, height = 360, left = 132, right = 28, top = 28, bottom = 88;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const factor = consumptionUnit === 'L' ? 1000 : 1;
  const unitLabel = consumptionUnit === 'L' ? 'L' : 'm³';
  const highest = Math.max(0, ...items.map((item) => Math.max(item.consumo, item.meta || 0) * factor));
  const { maximum, interval } = calculateConsumptionAxis(highest, factor);
  const axisDecimals = consumptionUnit === 'm3' && interval < 1
    ? (Math.abs(interval * 10 - Math.round(interval * 10)) < 1e-8 ? 1 : 2)
    : 0;
  const colors = ['#1689b5', '#39a58b', '#8065bd', '#db8c38', '#d65d75', '#4778c7', '#8a9d35', '#9b6b51'];
  const slot = plotWidth / items.length;
  const barWidth = Math.min(82, slot * 0.46);
  const grid = Array.from({ length: Math.round(maximum / interval) + 1 }, (_, index) => {
    const value = index * interval;
    const y = top + (1 - value / maximum) * plotHeight;
    return `<line x1="${left}" y1="${y}" x2="${width-right}" y2="${y}" class="chart-grid"/><text x="${left-12}" y="${y+4}" text-anchor="end" class="chart-label">${formatNumber(value, axisDecimals)}</text>`;
  }).join('');
  const bars = items.map((item, index) => {
    const center = left + slot * (index + 0.5);
    const color = colors[index % colors.length];
    const shownConsumption = item.consumo * factor;
    const shownGoal = item.meta === null ? null : item.meta * factor;
    const barHeight = Math.max(0, (shownConsumption / maximum) * plotHeight);
    const y = top + plotHeight - barHeight;
    const goalY = shownGoal !== null ? top + plotHeight - (shownGoal / maximum) * plotHeight : null;
    const label = item.nome.length > 20 ? `${item.nome.slice(0, 18)}…` : item.nome;
    const consumptionLabelY = Math.max(top + 16, y - 11);
    return `<g data-chart-item><rect x="${(center-barWidth/2).toFixed(1)}" y="${y.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${Math.max(barHeight, item.consumo > 0 ? 2 : 0).toFixed(1)}" rx="7" fill="${color}" class="consumption-bar"><title>${escapeHtml(item.nome)}: ${formatNumber(shownConsumption)} ${unitLabel}</title></rect>${goalY !== null ? `<line x1="${(center-slot*0.34).toFixed(1)}" y1="${goalY.toFixed(1)}" x2="${(center+slot*0.34).toFixed(1)}" y2="${goalY.toFixed(1)}" class="chart-goal" data-goal-line><title>Meta mensal de ${escapeHtml(item.nome)}: ${formatNumber(shownGoal)} ${unitLabel}</title></line>` : ''}<text x="${center.toFixed(1)}" y="${height-53}" text-anchor="middle" class="chart-label chart-unit-label">${escapeHtml(label)}</text><text x="${center.toFixed(1)}" y="${consumptionLabelY.toFixed(1)}" text-anchor="middle" class="chart-value-label consumption-value-label" data-consumption-label>${formatNumber(shownConsumption, 2)}</text></g>`;
  }).join('');
  const legend = items.map((item, index) => `<span><i class="chart-legend-dot" style="background:${colors[index % colors.length]}"></i>${escapeHtml(item.nome)}</span>`).join('');
  const goalLegend = items.filter((item) => item.meta !== null).map((item) => `<span><i class="chart-legend-dash chart-goal-key"></i>Meta ${escapeHtml(item.nome)}: ${formatNumber(item.meta * factor)} ${unitLabel}</span>`).join('');
  return `<div class="consumption-chart"><div class="chart-legend">${legend}<span><i class="chart-legend-dash chart-goal-key"></i>Limite da meta</span>${goalLegend}</div><div class="bar-chart-scroll"><svg viewBox="0 ${-8} ${width} ${height+8}" role="img" aria-label="Gráfico de barras comparando consumo e meta mensal das unidades selecionadas">${grid}${bars}<text x="${left}" y="${height-12}" class="chart-axis-title">Consumo acumulado e meta (${unitLabel})</text></svg></div></div>`;
}

function updateConsumptionGoalGaps(svg) {
  if (!svg) return;
  const viewBox = svg.viewBox.baseVal;
  const scale = viewBox.width ? svg.getBoundingClientRect().width / viewBox.width : 1;
  const collisionDistance = 6 / Math.max(scale, 0.01);
  const sidePadding = 7 / Math.max(scale, 0.01);
  svg.querySelectorAll('[data-chart-item]').forEach((group) => {
    const line = group.querySelector('[data-goal-line]');
    const label = group.querySelector('[data-consumption-label]');
    if (!line || !label) return;
    group.querySelectorAll('[data-gap-segment]').forEach((segment) => segment.remove());
    line.style.display = '';
    const box = label.getBBox();
    const lineY = Number(line.getAttribute('y1'));
    const verticalGap = lineY < box.y ? box.y - lineY : (lineY > box.y + box.height ? lineY - (box.y + box.height) : 0);
    if (verticalGap > collisionDistance) return;
    const x1 = Number(line.getAttribute('x1'));
    const x2 = Number(line.getAttribute('x2'));
    const gapLeft = Math.max(x1, box.x - sidePadding);
    const gapRight = Math.min(x2, box.x + box.width + sidePadding);
    if (gapLeft >= gapRight) return;
    const makeSegment = (start, end) => {
      if (end - start < 1) return;
      const segment = line.cloneNode(true);
      segment.removeAttribute('data-goal-line');
      segment.dataset.gapSegment = 'true';
      segment.setAttribute('x1', start.toFixed(2));
      segment.setAttribute('x2', end.toFixed(2));
      segment.querySelector('title')?.remove();
      group.insertBefore(segment, label);
    };
    makeSegment(x1, gapLeft);
    makeSegment(gapRight, x2);
    line.style.display = 'none';
  });
}

function watchConsumptionGoalGaps(container) {
  const svg = container?.querySelector('.bar-chart-scroll svg');
  if (!svg) return;
  const update = () => updateConsumptionGoalGaps(svg);
  window.requestAnimationFrame(update);
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(update);
    observer.observe(svg);
    svg._goalGapObserver?.disconnect();
    svg._goalGapObserver = observer;
  }
}

async function refreshConsumptionComparison() {
  const ids = [...consumptionSelectedUnitIds];
  if (!ids.length) return;
  const selectedMonth = consumptionSelectedMonth || getCurrentMonthValue();
  const [dashboards, historyData, unitsData] = await Promise.all([
    loadSelectedConsumption(ids, selectedMonth),
    loadConsumptionHistory(ids, selectedMonth),
    api('/api/unidades')
  ]);
  if (currentPage !== 'consumo' || selectedMonth !== consumptionSelectedMonth || ids.join(',') !== consumptionSelectedUnitIds.join(',')) return;
  const chartData = buildConsumptionComparison(unitsData.unidades, ids, dashboards);
  const total = chartData.reduce((sum, item) => sum + item.consumo, 0);
  const page = document.getElementById('page-content');
  if (!page) return;
  const summary = page.querySelector('.consumption-total');
  if (summary) summary.innerHTML = `<strong>${formatConsumption(total)}</strong><small>Consumo somado das unidades selecionadas</small>`;
  const chart = page.querySelector('[data-unit-consumption-chart] .consumption-chart');
  if (chart) {
    const nextMarkup = document.createElement('div');
    nextMarkup.innerHTML = renderMultiUnitBarChart(chartData);
    const nextChart = nextMarkup.firstElementChild;
    const oldLegend = chart.querySelector('.chart-legend');
    const oldSvg = chart.querySelector('.bar-chart-scroll svg');
    const nextLegend = nextChart?.querySelector('.chart-legend');
    const nextSvg = nextChart?.querySelector('.bar-chart-scroll svg');
    // Mantém o contêiner horizontal existente para não interromper o gesto de arrastar no celular.
    if (oldLegend && oldSvg && nextLegend && nextSvg) {
      oldLegend.replaceWith(nextLegend);
      oldSvg.replaceWith(nextSvg);
    } else if (nextChart) {
      chart.replaceWith(nextChart);
    }
    watchConsumptionGoalGaps(page.querySelector('[data-unit-consumption-chart]'));
  }
  const trend = page.querySelector('.monthly-history-chart');
  if (trend) {
    const previousTrendScroll = trend.querySelector('.monthly-trend-scroll')?.scrollLeft || 0;
    trend.innerHTML = renderMonthlyTrendChart(historyData.historico || [], ids, selectedMonth);
    bindMonthlyTrendInteractions(historyData.historico || []);
    const nextTrendScroll = trend.querySelector('.monthly-trend-scroll');
    if (nextTrendScroll) nextTrendScroll.scrollLeft = previousTrendScroll;
  }
  const warnings = page.querySelector('.goal-warnings');
  if (warnings) { warnings.innerHTML = renderSelectedGoalWarnings(chartData); bindGoalShortcuts(warnings); }
  const records = mergeConsumptionRecords(dashboards);
  const rows = records.map((row) => `<tr><td>${escapeHtml(row.nome_unidade || '—')}</td><td>${escapeHtml(row.numero_serie)}</td><td>${formatDateTimeDisplay(row.data_hora_leitura)}</td><td>${formatConsumption(row.consumo_periodo_m3)}</td><td>${formatConsumption(row.leitura_total_m3)}</td></tr>`);
  const panel = page.querySelector('.reading-history-panel');
  if (panel) {
    const oldTable = panel.querySelector('.table-wrap, .empty-state');
    if (oldTable) {
      const nextMarkup = document.createElement('div');
      nextMarkup.innerHTML = tableMarkup(['Unidade', 'Hidrômetro', 'Data e hora', 'Consumo no intervalo', 'Leitura total do hidrômetro'], rows, 'Ainda não há leituras nas unidades selecionadas.', 'reading-history-table table-centered');
      const nextTable = nextMarkup.firstElementChild;
      const oldBody = oldTable.querySelector('tbody');
      const nextBody = nextTable?.querySelector('tbody');
      if (oldTable.classList.contains('table-wrap') && nextTable?.classList.contains('table-wrap') && oldBody && nextBody) {
        // Atualiza somente as linhas e preserva o mesmo painel rolável e sua posição/gesto de toque.
        oldBody.replaceWith(nextBody);
      } else {
        oldTable.replaceWith(nextTable);
      }
    }
    const subtitle = panel.querySelector('.panel-heading p');
    if (subtitle) subtitle.textContent = `${records.length} de até 50 registros das unidades selecionadas.`;
  }
}

let runSimulationTick = null;

function playAlertTone() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!alertAudioContext) alertAudioContext = new AudioContextClass();
    const context = alertAudioContext;
    if (context.state === 'suspended') context.resume();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine'; oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(1, context.currentTime + 0.015);
    gain.gain.setValueAtTime(1, context.currentTime + 0.16);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.24);
    oscillator.connect(gain); gain.connect(context.destination);
    oscillator.start(); oscillator.stop(context.currentTime + 0.25);
  } catch (_) {}
}

function primeAlertAudio() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!alertAudioContext) alertAudioContext = new AudioContextClass();
    if (alertAudioContext.state === 'suspended') alertAudioContext.resume();
  } catch (_) {}
}

async function toggleContinuousSimulation() {
  if (!simulationActive) primeAlertAudio();
  if (currentUser?.perfil === 'Gestor' && !consumptionSelectedUnitIds.length) {
    showGlobalNotice('Selecione pelo menos uma unidade para simular.', 'error');
    return;
  }
  try {
    const payload = { ativo: !simulationActive, acelerado: simulationAccelerated };
    if (currentUser?.perfil === 'Gestor') payload.unidades = [...consumptionSelectedUnitIds];
    const result = await api('/api/simulador/estado', { method: 'POST', body: JSON.stringify(payload) });
    simulationActive = Boolean(result.estado?.ativo);
    simulationAccelerated = Boolean(result.estado?.acelerado);
    await renderConsumo();
    showGlobalNotice(simulationActive ? 'Simulação ativada para a empresa. Os outros dispositivos serão atualizados automaticamente.' : 'Simulação pausada para a empresa.', 'success');
  } catch (error) {
    showGlobalNotice(error.message, 'error');
  }
}

async function syncSimulationState() {
  if (!currentUser || !canManageCases() || simulationStatusInFlight) return;
  simulationStatusInFlight = true;
  try {
    const data = await api('/api/simulador/estado');
    const previousActive = simulationActive;
    const previousAccelerated = simulationAccelerated;
    simulationActive = Boolean(data.estado?.ativo);
    simulationAccelerated = Boolean(data.estado?.acelerado);
    const startButton = document.getElementById('simulate-consumption');
    if (startButton) startButton.textContent = simulationActive ? 'Ⅱ Pausar simulação' : '▶ Iniciar simulação';
    const speedButton = document.getElementById('simulation-speed');
    if (speedButton) speedButton.textContent = simulationAccelerated ? '⚡ Leitura Acelerada' : 'Acelerar leituras ×5';
    const eventTime = String(data.estado?.ultima_execucao || '');
    if (eventTime && eventTime !== lastSimulationEvent) {
      lastSimulationEvent = eventTime;
      const result = data.estado?.ultimo_resultado || {};
      if (Number(result.alertasGerados) > 0 && result.mensagem) {
        showGlobalNotice(result.mensagem, 'alert');
        if (alertSoundEnabled) playAlertTone();
        refreshAlertBadge();
      }
    }
    if (currentPage === 'consumo' && previousActive !== simulationActive) {
      const button = document.getElementById('simulate-consumption');
      if (button) button.setAttribute('aria-pressed', String(simulationActive));
    }
    if (previousAccelerated !== simulationAccelerated && currentPage === 'consumo') {
      const button = document.getElementById('simulation-speed');
      if (button) button.textContent = simulationAccelerated ? '⚡ Leitura Acelerada' : 'Acelerar leituras ×5';
    }
  } catch (_) {
    // A falha temporária de consulta não altera o estado exibido nem interrompe a tela.
  } finally {
    simulationStatusInFlight = false;
  }
}

function startSimulationStatusSync() {
  if (!currentUser || !canManageCases()) return;
  if (simulationStatusTimer) return;
  syncSimulationState();
  simulationStatusTimer = window.setInterval(syncSimulationState, 5000);
}

function getCurrentMonthValue() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function monthName(value) {
  if (!/^\d{4}-\d{2}$/.test(value)) return value;
  const [year, month] = value.split('-').map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
}

async function renderHistoricoConsumo() {
  const [historyData, unitData, meterData] = await Promise.all([api('/api/historico-consumo'), api('/api/unidades'), api('/api/hidrometros')]);
  const unidades = unitData.unidades;
  const hidrometros = meterData.hidrometros;
  const history = historyData.historico;
  const unitFilter = unidades.map((u) => `<option value="${Number(u.id_unidade)}">${escapeHtml(u.nome_unidade)}</option>`).join('');
  const meterSummary = (unitId) => {
    const selectedUnit = unidades.find((unit) => Number(unit.id_unidade) === Number(unitId));
    const meters = hidrometros.filter((meter) => Number(meter.id_unidade) === Number(unitId) && meter.status === 'Ativo');
    const meterNames = meters.map((meter) => `${meter.nome_hidrometro || 'Hidrômetro'} (${meter.numero_serie})`).join(', ');
    return selectedUnit
      ? `A conta será associada à unidade ${selectedUnit.nome_unidade}. O histórico é mensal da conta e não corresponde a uma leitura individual${meters.length ? `; hidrômetros ativos na unidade: ${meterNames}` : '; não há hidrômetros ativos cadastrados nesta unidade'}.`
      : 'Escolha uma unidade para ver a qual estabelecimento o registro será associado.';
  };
  const orderedHistory = [...history].sort((a, b) => Number(a.id_unidade) - Number(b.id_unidade) || String(a.periodo_referencia).localeCompare(String(b.periodo_referencia)));
  const previousBillByUnit = new Map();
  const billDeltaByRow = new Map();
  orderedHistory.forEach((row) => {
    const unitId = Number(row.id_unidade);
    const previous = previousBillByUnit.get(unitId);
    if (previous) {
      const difference = Number(row.valor_conta) - Number(previous.valor_conta);
      const percent = Number(previous.valor_conta) > 0 ? (difference / Number(previous.valor_conta)) * 100 : null;
      billDeltaByRow.set(row, { difference, percent });
    }
    previousBillByUnit.set(unitId, row);
  });
  const historyRows = history.map((r) => {
    const delta = billDeltaByRow.get(r);
    const billDifference = !delta
      ? '<span class="muted">—</span>'
      : (Math.abs(delta.difference) < 0.005
        ? '<span class="history-bill-delta">Sem alteração</span>'
        : `<span class="history-bill-delta ${delta.difference < 0 ? 'is-down' : 'is-up'}">${delta.difference < 0 ? 'Redução' : 'Aumento'} de ${formatCurrency(Math.abs(delta.difference))}${delta.percent === null ? '' : ` (${Math.abs(delta.percent).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%)`}</span>`);
    return `<tr><td>${escapeHtml(monthName(String(r.periodo_referencia).slice(0,7)))}</td><td>${escapeHtml(r.nome_unidade)}</td><td><strong>${formatConsumption(r.consumo_faturado_m3)}</strong></td><td>${formatConsumption(r.leitura_anterior_m3)} → ${formatConsumption(r.leitura_atual_m3)}</td><td>${formatCurrency(r.valor_conta)}</td><td>${billDifference}</td></tr>`;
  });
  const summary = unidades.map((unit) => {
    const list = history.filter((r) => Number(r.id_unidade) === Number(unit.id_unidade)).sort((a,b) => String(a.periodo_referencia).localeCompare(String(b.periodo_referencia)));
    if (!list.length) return '';
    const values = list.map((r) => Number(r.consumo_faturado_m3));
    const avg = values.reduce((a,b) => a+b,0)/values.length;
    const min = Math.min(...values), max = Math.max(...values), last = values.at(-1), previous = values.at(-2);
    const change = previous ? ((last-previous)/previous)*100 : null;
    const trend = change === null || Math.abs(change) < 5 ? 'stable' : change > 0 ? 'up' : 'down';
    const tip = trend === 'up' ? 'O consumo aumentou. Verifique possíveis desperdícios, vazamentos e equipamentos com consumo elevado. Compare horários e usos recentes para entender a variação; este aumento não confirma um vazamento.' : trend === 'down' ? 'O consumo diminuiu. Parabéns pela redução: mantenha as medidas que ajudaram a economizar e continue acompanhando torneiras, descargas e equipamentos.' : 'O consumo permaneceu estável, sem variação significativa. Continue acompanhando os próximos meses e mantenha os cuidados para evitar desperdícios.';
    return `<article class="panel history-unit-card"><div class="panel-heading"><div><h3>${escapeHtml(unit.nome_unidade)}</h3><p class="muted">Baseado em ${list.length} conta(s) fictícia(s)</p></div></div><div class="metrics-grid history-metrics">${metricCard('Média mensal', formatConsumption(avg), 'Média no período', '≈')}${metricCard('Maior consumo', formatConsumption(max), 'Maior valor no histórico', '↑')}${metricCard('Menor consumo', formatConsumption(min), 'Menor valor no histórico', '↓')}</div>${change === null ? '' : `<p class="history-change ${trend === 'up' ? 'is-up' : (trend === 'down' ? 'is-down' : '')}">${trend === 'stable' ? 'Consumo estável' : (trend === 'up' ? 'Aumento' : 'Redução')} ${trend === 'stable' ? '(variação inferior a 5%)' : `de ${formatNumber(Math.abs(change),1)}%`} no último mês comparado ao anterior.</p>`}<div class="history-bars">${list.map((r) => `<div class="history-bar-row"><span>${escapeHtml(monthName(String(r.periodo_referencia).slice(0,7)))}</span><div><i style="width:${Math.max(3, Number(r.consumo_faturado_m3)/Math.max(max,1)*100)}%"></i></div><strong>${formatConsumption(r.consumo_faturado_m3)}</strong></div>`).join('')}</div><div class="recommendation-card"><strong>Recomendação</strong><p>${tip}</p></div></article>`;
  }).join('');
  setContent('Histórico de consumo', `<div class="page-intro"><div><h2>Histórico de contas e análises</h2><p class="muted">Registre os números da conta de água para comparar o consumo entre meses. Os dados são demonstrativos.</p></div></div>
    <section class="panel form-panel compact-panel"><div class="panel-heading"><div><h2>Adicionar conta ao histórico</h2><p>Preencha na ordem abaixo. O sistema calcula o consumo pela diferença entre as duas leituras.</p></div></div>
      <form id="history-form" class="form-stack">
        <div class="history-form-step"><h3>1. Unidade e mês da conta</h3><div class="form-grid"><label>Unidade<select name="id_unidade" id="history-unit" required><option value="">Selecione uma unidade</option>${unitFilter}</select></label><label>Mês de referência<input type="month" name="periodo_referencia" required><span class="field-help">Use o mês impresso na conta.</span></label></div><p id="history-meter-context" class="field-help">${escapeHtml(meterSummary(''))}</p></div>
        <div class="history-form-step"><h3>2. Leituras do hidrômetro na conta</h3><p class="field-help">Informe os valores anterior e atual impressos na conta. Ambos são leituras acumuladas em metros cúbicos; não digite aqui o consumo do período.</p><div class="form-grid"><label>Leitura anterior do hidrômetro (m³)<input type="number" min="0" step="0.001" name="leitura_anterior_m3" required placeholder="Ex.: 1250.000"></label><label>Leitura atual do hidrômetro (m³)<input type="number" min="0" step="0.001" name="leitura_atual_m3" required placeholder="Ex.: 1278.500"></label></div><div class="calculated-consumption"><strong>Consumo do período calculado</strong><output id="history-consumption-result">Preencha as duas leituras</output><small class="field-help">Leitura atual menos leitura anterior.</small></div></div>
        <div class="history-form-step"><h3>3. Valor cobrado</h3><label>Valor total da conta<div class="money-input-wrap"><span aria-hidden="true">R$</span><input type="text" inputmode="decimal" autocomplete="off" name="valor_conta" required placeholder="00,00" aria-label="Valor total da conta em reais"></div><span class="field-help">Digite o valor total cobrado na conta de água.</span></label></div>
        <div class="form-actions"><button class="button primary" type="submit">Adicionar ao histórico</button></div>
      </form>
    </section>
    <div class="unit-switch" role="group" aria-label="Unidade de apresentação do histórico"><span>Exibir em</span><button type="button" data-history-unit="m3" aria-pressed="${consumptionUnit === 'm3'}" class="${consumptionUnit === 'm3' ? 'active' : ''}">m³</button><button type="button" data-history-unit="L" aria-pressed="${consumptionUnit === 'L'}" class="${consumptionUnit === 'L' ? 'active' : ''}">Litros (L)</button><small>Os registros e cálculos permanecem em m³.</small></div>
    <div class="history-analysis-grid">${summary || '<section class="panel empty-state"><h3>Histórico indisponível</h3><p>Cadastre uma unidade ou adicione uma conta para iniciar as análises.</p></section>'}</div>
    <section class="panel content-panel"><div class="panel-heading"><div><h2>Contas cadastradas</h2></div></div>${tableMarkup(['Mês', 'Unidade', 'Consumo faturado', 'Leituras anterior e atual', 'Valor da conta', 'Diferença para o mês anterior'], historyRows, 'Nenhuma conta no histórico ainda.', 'billing-history-table table-centered')}<p class="field-help">A diferença compara o valor da conta com o mês anterior da mesma unidade. A primeira conta de cada unidade aparece sem comparação.</p></section>`);
  const form = document.getElementById('history-form');
  const historyUnit = document.getElementById('history-unit');
  const historyMeterContext = document.getElementById('history-meter-context');
  historyUnit?.addEventListener('change', () => { if (historyMeterContext) historyMeterContext.textContent = meterSummary(historyUnit.value); });
  const updateHistoryConsumption = () => {
    const anteriorField = form?.elements.leitura_anterior_m3, atualField = form?.elements.leitura_atual_m3;
    const out = document.getElementById('history-consumption-result');
    if (!anteriorField || !atualField || !out) return;
    const anterior = Number(anteriorField.value), atual = Number(atualField.value);
    if (!anteriorField.value || !atualField.value) { out.textContent = 'Preencha as duas leituras'; atualField.setCustomValidity(''); return; }
    if (atual < anterior) { out.textContent = 'A leitura atual deve ser igual ou maior que a anterior'; atualField.setCustomValidity('A leitura atual precisa ser igual ou maior que a leitura anterior.'); return; }
    atualField.setCustomValidity(''); out.textContent = formatConsumption(atual - anterior);
  };
  document.querySelectorAll('[data-history-unit]').forEach((button) => button.addEventListener('click', () => { consumptionUnit = button.dataset.historyUnit; try { window.localStorage.setItem('aqualyse-consumption-unit', consumptionUnit); } catch (_) {} renderHistoricoConsumo(); }));
  form?.querySelectorAll('[name=leitura_anterior_m3], [name=leitura_atual_m3]').forEach(input=>input.addEventListener('input',updateHistoryConsumption));
  const moneyInput = form?.elements.valor_conta;
  const validateMoney = () => {
    const digits = moneyInput.value.replace(/[^0-9]/g, '');
    const validShape = /^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{0,2})?$/.test(moneyInput.value);
    moneyInput.setCustomValidity(validShape && digits.length <= 12 ? '' : 'Informe um valor em reais válido, usando vírgula para os centavos.');
  };
  moneyInput?.addEventListener('input', () => {
    const clean = moneyInput.value.replace(/[^0-9,.]/g, '').replace(/,(?=.*[,])/g, '');
    if (clean !== moneyInput.value) moneyInput.value = clean;
    validateMoney();
  });
  moneyInput?.addEventListener('blur', () => {
    const parsed = parseBrazilianMoney(moneyInput.value);
    if (Number.isFinite(parsed)) { moneyInput.value = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(parsed); moneyInput.setCustomValidity(''); }
  });
  form?.addEventListener('submit', async (event) => { event.preventDefault(); validateMoney(); if (!form.reportValidity()) return; const body = Object.fromEntries(new FormData(form).entries()); body.id_unidade = Number(body.id_unidade); for (const key of ['leitura_anterior_m3','leitura_atual_m3']) body[key] = Number(body[key]); body.valor_conta = parseBrazilianMoney(body.valor_conta); if (!Number.isFinite(body.valor_conta)) { moneyInput.setCustomValidity('Informe um valor em reais válido, usando vírgula para os centavos.'); moneyInput.reportValidity(); return; } try { const result = await api('/api/historico-consumo', { method: 'POST', body: JSON.stringify(body) }); await renderHistoricoConsumo(); showPageNotice(result.mensagem, 'success'); } catch (error) { showNotice(form, error.message, 'error'); } });
}

async function renderMetas(selectedMonth = getCurrentMonthValue()) {
  if (selectedMonth > getCurrentMonthValue()) selectedMonth = getCurrentMonthValue();
  const [metaData, unitData, configData, historyData] = await Promise.all([api('/api/metas'), api('/api/unidades'), api('/api/configuracoes/unidades'), api('/api/historico-consumo')]);
  const metas = metaData.metas.filter((row) => String(row.periodo_inicio).slice(0, 7) === selectedMonth);
  const unidades = unitData.unidades;
  const manager = canManageCases();
  const settingsByUnit = new Map(configData.configuracoes.map((item) => [Number(item.id_unidade), item]));
  const displayFactor = consumptionUnit === 'L' ? 1000 : 1;
  const displayUnit = consumptionUnit === 'L' ? 'L' : 'm³';
  const metasAtivas = metas.filter((row) => row.status === 'Ativa');
  const metasDoMes = metas.filter((row) => row.status !== 'Cancelada' && String(row.periodo_inicio).slice(0, 7) === selectedMonth);
  const totalMeta = metasDoMes.reduce((sum, row) => sum + Number(row.limite_consumo_m3), 0);
  const totalConsumo = metasDoMes.reduce((sum, row) => sum + Number(row.consumo_real), 0);
  const excedidas = metasDoMes.filter((row) => Number(row.consumo_real) > Number(row.limite_consumo_m3));
  const atingidas = metasDoMes.filter((row) => Number(row.consumo_real) === Number(row.limite_consumo_m3));
  const unitOptions = unidades.map((unit) =>
    `<option value="${Number(unit.id_unidade)}">${escapeHtml(unit.nome_unidade)}</option>`
  ).join('');

  const rows = metas.map((row) => {
    const target = Number(row.limite_consumo_m3);
    const real = Number(row.consumo_real);
    const percent = target > 0 ? (real / target) * 100 : 0;
    const exceeded = row.status !== 'Cancelada' && real > target;
    const attained = row.status !== 'Cancelada' && real === target;
    const threshold = Number(settingsByUnit.get(Number(row.id_unidade))?.percentual_alerta_preventivo || 80);
    const near = row.status === 'Ativa' && !exceeded && !attained && percent >= threshold;
    const status = row.status === 'Cancelada' ? 'Não vigente' : (exceeded ? 'Meta ultrapassada' : (attained ? 'Meta atingida' : (near ? 'Próxima do limite' : (row.status === 'Ativa' ? 'Dentro da meta' : 'Não vigente'))));
    const progress = Math.min(100, Math.max(0, percent));
    return `<tr>
      <td><strong>${escapeHtml(row.nome_unidade)}</strong></td>
      <td>${formatNumber(target * displayFactor)} ${displayUnit}</td>
      <td><strong>${formatNumber(real * displayFactor)} ${displayUnit}</strong><div class="goal-progress"><span class="${exceeded ? 'is-over' : (near ? 'is-near' : '')}" style="width:${progress.toFixed(2)}%"></span></div><small>${formatNumber(percent, 1)}% da meta</small></td>
      <td><span class="status-text ${exceeded || attained ? '' : 'is-active'}">${status}</span></td>
      <td>${escapeHtml(row.status)}</td>
      ${actionCell(row.id_meta, { edit: manager, remove: manager })}
    </tr>`;
  });

  setContent('Metas mensais', `
    <div class="page-intro"><div><h2>Metas de consumo por unidade</h2><p class="muted">Defina o limite mensal e acompanhe o consumo acumulado dos hidrômetros das unidades acessíveis.</p></div></div>
    <section class="panel form-panel compact-panel month-selector-panel">
      <div class="form-grid">
        <label>Mês de acompanhamento<input type="month" id="goal-month-filter" value="${escapeHtml(selectedMonth)}" max="${escapeHtml(getCurrentMonthValue())}" required></label>
        <div class="field-help month-summary">Exibindo metas de <strong>${escapeHtml(monthName(selectedMonth))}</strong>. O total de consumo considera todas as leituras do período selecionado.</div>
      </div>
    </section>
    <div class="unit-switch" role="group" aria-label="Unidade de apresentação das metas"><span>Exibir em</span><button type="button" data-goal-unit="m3" aria-pressed="${consumptionUnit === 'm3'}" class="${consumptionUnit === 'm3' ? 'active' : ''}">m³</button><button type="button" data-goal-unit="L" aria-pressed="${consumptionUnit === 'L'}" class="${consumptionUnit === 'L' ? 'active' : ''}">Litros (L)</button><small>Os limites permanecem salvos em m³.</small></div>
    <div class="metrics-grid">
      ${metricCard('Metas vigentes', metasAtivas.length, 'Metas ativas neste mês', '◎', 'scroll:goals-table-panel')}
      ${metricCard('Limite definido', `${formatNumber(totalMeta * displayFactor)} ${displayUnit}`, 'Soma das metas válidas no mês selecionado', '⌁', 'scroll:goals-table-panel')}
      ${metricCard('Consumo acumulado', `${formatNumber(totalConsumo * displayFactor)} ${displayUnit}`, 'Consumo acumulado no mês selecionado', '↗', `consumption-month:${selectedMonth}`)}
      ${metricCard('Metas atingidas ou ultrapassadas', excedidas.length + atingidas.length, 'Consumo igual ou acima do limite mensal', '!', 'scroll:goals-table-panel')}
    </div>
    ${excedidas.length ? `<div class="notice error-notice goal-warning"><strong>Atenção: há ${excedidas.length} meta(s) ultrapassada(s) neste mês.</strong> Confira a aba Alertas para consultar os eventos e registre o acompanhamento em Inspeções.</div>` : ''}
    ${manager ? `<section class="panel form-panel compact-panel"><div class="panel-heading"><div><h2>Definir meta mensal</h2><p>A meta se aplica ao consumo somado dos hidrômetros no mês. A sugestão aplica a redução escolhida à média histórica das contas cadastradas; confira a média e a quantidade de contas, aplique a sugestão e salve para registrar a meta.</p></div></div>
      ${unidades.length ? `<form id="goal-form" class="form-stack">
        <input type="hidden" name="periodo" value="${escapeHtml(selectedMonth)}">
        <div class="form-grid">
          <label>Unidade<select name="id_unidade" required><option value="">Selecione uma unidade</option>${unitOptions}</select></label>
          <label>Limite mensal (${displayUnit})<input name="limite_consumo_m3" id="goal-limit-input" type="number" min="${consumptionUnit === 'L' ? '1' : '0.001'}" step="${consumptionUnit === 'L' ? '1' : '0.001'}" placeholder="Ex.: ${consumptionUnit === 'L' ? '1200000' : '1200'}" required></label>
        </div>
        <input type="hidden" name="percentual_reducao" id="goal-reduction-value" value="10">
        <div class="form-grid"><label>Redução desejada (%)<input id="goal-reduction" type="number" min="0" max="99.99" step="0.01" value="10" required><span class="field-help">Reduções elevadas tornam a meta mais difícil de alcançar. Escolha o percentual conforme a unidade; valores devem ser menores que 100%.</span></label><div class="suggestion-box" id="goal-suggestion">Escolha uma unidade para calcular uma sugestão a partir do histórico.</div></div>
        <button type="button" class="button secondary" id="apply-goal-suggestion">Usar meta sugerida</button>
        <label>Descrição (opcional)<input name="descricao" maxlength="255" placeholder="Ex.: Limite de consumo para novembro"></label>
        <div class="form-actions"><button class="button primary" type="submit">Salvar meta do mês</button></div>
      </form>` : '<div class="notice">Você ainda não tem unidades associadas.</div>'}
    </section>` : ''}
    ${manager ? `<section class="panel content-panel"><div class="panel-heading"><div><h2>Preferências de alertas por unidade</h2><p>O alerta preventivo da meta e o aumento sobre o padrão do hidrômetro são controles independentes.</p></div></div><div class="unit-config-grid">${configData.configuracoes.map((c) => `<form class="unit-config-card" data-unit-config="${Number(c.id_unidade)}"><h3>${escapeHtml(c.nome_unidade)}</h3><label>Alerta preventivo ao atingir a meta (%)<input name="percentual_alerta_preventivo" type="number" min="1" max="99" step="1" value="${Number(c.percentual_alerta_preventivo)}" required></label><label>Aumento permitido sobre o consumo habitual (%)<input name="percentual_aumento_habitual" type="number" min="0" max="500" step="1" value="${Number(c.percentual_aumento_habitual ?? 20)}" required></label><span class="field-help">Defina quanto o consumo pode aumentar em relação ao padrão habitual antes que a plataforma gere um Alerta.</span><button class="button secondary" type="submit">Salvar preferências</button></form>`).join('')}</div></section>` : ''}
    <section class="panel content-panel" id="goals-table-panel"><div class="panel-heading"><div><h2>Metas de ${escapeHtml(monthName(selectedMonth))}</h2><p>O consumo real é calculado a partir das leituras registradas no banco de dados.</p></div></div>
      ${tableMarkup(['Unidade', 'Limite mensal', 'Consumo acumulado', 'Situação', 'Status', ...(manager ? ['Ações'] : [])], rows, 'Nenhuma meta foi definida para este mês. Um Gestor ou Administrador pode cadastrar uma meta acima.', 'goals-table table-centered')}
    </section>
    <div class="info-strip"><span class="info-symbol">!</span><div><strong>Como os alertas funcionam</strong><p>O alerta preventivo usa o percentual configurado para cada unidade. Ao atingir 100%, o sistema gera um alerta de meta excedida. Picos são analisados separadamente comparando as leituras recentes, sem depender da meta.</p></div></div>`);

  const goalForm = document.getElementById('goal-form');
  const goalUnit = goalForm?.elements.id_unidade;
  const reductionInput = document.getElementById('goal-reduction');
  const suggestion = document.getElementById('goal-suggestion');
  const suggestionValue = () => {
    const list = historyData.historico.filter((item) => Number(item.id_unidade) === Number(goalUnit?.value));
    const reduction = Number(reductionInput?.value);
    if (!list.length || !Number.isFinite(reduction) || reduction < 0 || reduction >= 100) return null;
    return list.reduce((sum, item) => sum + Number(item.consumo_faturado_m3), 0) / list.length * (1 - reduction / 100);
  };
  const refreshSuggestion = () => { const list = historyData.historico.filter((item) => Number(item.id_unidade) === Number(goalUnit?.value)); const reduction = Number(reductionInput?.value); const validReduction = Number.isFinite(reduction) && reduction >= 0 && reduction < 100; const value = suggestionValue(); if (!suggestion) return; suggestion.textContent = !validReduction ? 'Informe uma redução maior ou igual a 0% e menor que 100%.' : (!list.length ? 'Sem contas cadastradas para esta unidade. Digite uma meta manualmente.' : `Média de ${formatNumber(list.reduce((a,b) => a + Number(b.consumo_faturado_m3),0)/list.length*displayFactor)} ${displayUnit} (${list.length} conta(s)). Com redução de ${formatNumber(reduction, 2)}%, a meta sugerida é ${formatNumber(value*displayFactor)} ${displayUnit}.`); const hiddenReduction = document.getElementById('goal-reduction-value'); if (hiddenReduction && validReduction) hiddenReduction.value = String(reduction); reductionInput?.setCustomValidity(validReduction ? '' : 'Use um percentual entre 0% e menos de 100%.'); };
  goalUnit?.addEventListener('change', refreshSuggestion); reductionInput?.addEventListener('input', refreshSuggestion); refreshSuggestion();
  document.getElementById('apply-goal-suggestion')?.addEventListener('click', () => { const value = suggestionValue(); if (value !== null) document.getElementById('goal-limit-input').value = (value*displayFactor).toFixed(consumptionUnit === 'L' ? 0 : 3); });
  document.querySelectorAll('[data-goal-unit]').forEach((button) => button.addEventListener('click', () => { consumptionUnit = button.dataset.goalUnit; try { window.localStorage.setItem('aqualyse-consumption-unit', consumptionUnit); } catch (_) {} renderMetas(selectedMonth); }));
  document.querySelectorAll('[data-unit-config]').forEach((form) => form.addEventListener('submit', async (event) => { event.preventDefault(); const values = Object.fromEntries(new FormData(form).entries()); values.percentual_alerta_preventivo = Number(values.percentual_alerta_preventivo); values.percentual_aumento_habitual = Number(values.percentual_aumento_habitual); try { const result = await api(`/api/configuracoes/unidades/${Number(form.dataset.unitConfig)}`, { method: 'PUT', body: JSON.stringify(values) }); showGlobalNotice(result.mensagem, 'success'); } catch (error) { showNotice(form, error.message, 'error'); } }));

  const monthFilter = document.getElementById('goal-month-filter');
  if (monthFilter) monthFilter.addEventListener('change', () => {
    if (monthFilter.value > getCurrentMonthValue()) { monthFilter.value = getCurrentMonthValue(); showGlobalNotice('Não é possível selecionar meses futuros.', 'error'); return; }
    if (monthFilter.value) renderMetas(monthFilter.value);
  });
  const form = document.getElementById('goal-form');
  if (form) form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(form).entries());
    body.percentual_reducao = Number(body.percentual_reducao);
    body.limite_consumo_m3 = Number(body.limite_consumo_m3) / displayFactor;
    try {
      const result = await api('/api/metas', { method: 'POST', body: JSON.stringify(body) });
      await renderMetas(selectedMonth);
      showPageNotice(result.mensagem, 'success');
    } catch (error) { showNotice(form, error.message, 'error'); }
  });
  if (manager) bindRecordActions('metas', async (id) => {
    const row = metas.find((item) => Number(item.id_meta) === id);
    if (!row) return;
    const body = await editRecordForm(`Editar meta #${id}`, [
      { name: 'limite_consumo_m3', label: `Novo limite mensal (${displayUnit})`, type: 'number', value: Number(row.limite_consumo_m3)*displayFactor, number: true, min: consumptionUnit === 'L' ? '1' : '0.001', step: consumptionUnit === 'L' ? '1' : '0.001', required: true },
      { name: 'descricao', label: 'Descrição', type: 'text', value: row.descricao || '', maxlength: 255 },
      { name: 'status', label: 'Status', type: 'select', value: row.status, required: true, options: [
        { value: 'Ativa', label: 'Ativa' }, { value: 'Encerrada', label: 'Encerrada' }, { value: 'Cancelada', label: 'Cancelada' }
      ] }
    ], { requirePassword: true });
    if (!body) return;
    body.limite_consumo_m3 /= displayFactor;
    const result = await api(`/api/metas/${id}`, { method: 'PUT', body: JSON.stringify(body) });
    await renderMetas(selectedMonth);
    showGlobalNotice(result.mensagem, 'success');
  }, '/api/metas', { requirePassword: true });
}

async function renderAlertas() {
  const data = await api('/api/alertas');
  restoreAlertFilters();
  const todosAlertas = data.alertas || [];
  const years = [...new Set([
    ...todosAlertas.map((row) => String(row.data_hora || '').slice(0, 4)).filter((year) => /^\d{4}$/.test(year)),
    String(new Date().getFullYear()),
    alertFilterYear
  ].filter(Boolean))].sort((a, b) => Number(b) - Number(a));
  const monthNames = Array.from({ length: 12 }, (_, index) => ({
    value: String(index + 1).padStart(2, '0'),
    label: new Date(2000, index, 1).toLocaleDateString('pt-BR', { month: 'long' })
  }));
  const alertas = todosAlertas.filter((row) => {
    const value = String(row.data_hora || '').slice(0, 10);
    const rowYear = value.slice(0, 4), rowMonth = value.slice(5, 7);
    const matchesDate = (!alertFilterYear || rowYear === alertFilterYear) && (!alertFilterMonth || rowMonth === alertFilterMonth);
    const matchesStatus = alertStatusFilter === 'all' ||
      (alertStatusFilter === 'history' ? Number(row.atendido) === 1 : Number(row.atendido) !== 1);
    return matchesDate && matchesStatus;
  });
  const normalizarNivel = (nivel) => String(nivel || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const alertasExibidos = alertLevelFilter ? alertas.filter((row) => normalizarNivel(row.nivel) === normalizarNivel(alertLevelFilter)) : alertas;
  const criticos = alertas.filter((row) => normalizarNivel(row.nivel) === 'critico').length;
  const altos = alertas.filter((row) => normalizarNivel(row.nivel) === 'alto').length;
  const medios = alertas.filter((row) => normalizarNivel(row.nivel) === 'medio').length;
  const baixos = alertas.filter((row) => normalizarNivel(row.nivel) === 'baixo').length;
  const rows = alertasExibidos.map((row) => {
    const shortDescription = String(row.descricao || '').split(/[.!?](?:\s|$)/)[0];
    return `<article class="alert-list-card">
      <button type="button" class="alert-summary-trigger" data-alert-details="${Number(row.id_alerta)}" aria-label="Abrir detalhes: ${escapeHtml(row.tipo_alerta)} - ${escapeHtml(row.nome_unidade)}">
        <span class="alert-summary-main"><strong>${escapeHtml(row.tipo_alerta)}</strong><span>${escapeHtml(row.nome_unidade)}</span>${shortDescription ? `<small>${escapeHtml(shortDescription)}</small>` : ''}</span>
        <span class="alert-summary-meta">${formatDateTimeDisplay(row.data_hora)}<span class="status-text ${['Critico','Alto'].includes(row.nivel) ? '' : 'is-active'}">${escapeHtml(row.nivel)}</span></span>
        <span class="alert-summary-open" aria-hidden="true">Ver detalhes →</span>
      </button>
      ${canManageCases() ? `<div class="alert-list-actions"><button type="button" class="button secondary row-action" data-record-edit="${Number(row.id_alerta)}">Editar</button></div>` : ''}
    </article>`;
  });
  const monthOptions = monthNames.map((item) => `<option value="${item.value}" ${alertFilterMonth === item.value ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('');
  const yearOptions = years.map((year) => `<option value="${year}" ${alertFilterYear === year ? 'selected' : ''}>${year}</option>`).join('');
  const statusOptions = [
    ['pending', 'Em andamento'], ['history', 'No histórico'], ['all', 'Todas']
  ].map(([value, label]) => `<option value="${value}" ${alertStatusFilter === value ? 'selected' : ''}>${label}</option>`).join('');
  const statusTitle = alertStatusFilter === 'history' ? 'Histórico de alertas' : (alertStatusFilter === 'all' ? 'Alertas encontrados' : 'Alertas em andamento');

  setContent('Alertas', `
    <div class="page-intro"><div><h2>Alertas de consumo</h2><p class="muted">Confira avisos, datas e prioridades. O andamento considera as inspeções relacionadas.</p></div></div>
    <section class="panel alert-interpretation" aria-labelledby="alert-guide-title">
      <div class="alert-guide-heading"><span class="alert-guide-main-icon" aria-hidden="true">ℹ</span><div><h2 id="alert-guide-title">Como entender os alertas</h2><p>Um alerta pede atenção, mas não confirma sozinho um vazamento.</p></div></div>
      <ul class="alert-guide-list">
        <li><span class="alert-guide-icon" aria-hidden="true">💧</span><div><strong>Proximidade da meta</strong><p>O consumo chegou perto do limite definido para o mês. Acompanhe as próximas leituras.</p></div></li>
        <li><span class="alert-guide-icon" aria-hidden="true">🎯</span><div><strong>Meta mensal excedida</strong><p>A soma do consumo do mês passou do limite cadastrado para a unidade.</p></div></li>
        <li><span class="alert-guide-icon" aria-hidden="true">📈</span><div><strong>Pico de consumo</strong><p>Uma leitura ficou acima do padrão recente. Pode haver mais uso naquele período; confira antes de concluir o motivo.</p></div></li>
      </ul>
      <div class="alert-guide-footer"><span aria-hidden="true">🔎</span><p><strong>O que fazer:</strong> confira a leitura e a meta mensal separadamente. Níveis baixo e médio pedem acompanhamento; alto e crítico merecem atenção primeiro. Registre uma inspeção para investigar. O alerta só vai para o histórico depois que a inspeção terminar e qualquer problema encontrado for marcado como resolvido.</p></div>
    </section>
    <section class="panel form-panel compact-panel alert-filter-panel" aria-label="Filtros dos alertas">
      <div class="alert-filter-grid">
        <label>Mês<select id="alerts-month-filter"><option value="">Todos os meses</option>${monthOptions}</select></label>
        <label>Ano<select id="alerts-year-filter"><option value="">Todos os anos</option>${yearOptions}</select></label>
        <label>Situação<select id="alerts-status-filter">${statusOptions}</select></label>
        <button type="button" class="button secondary alert-filter-clear" id="clear-alert-filters">Limpar filtros</button>
      </div>
      <p class="field-help">Exibindo ${alertasExibidos.length} de ${todosAlertas.length} alerta(s).${alertFilterMonth && alertFilterYear ? ` Período: ${escapeHtml(monthName(`${alertFilterYear}-${alertFilterMonth}`))}.` : ''}</p>
    </section>
    <div class="metrics-grid alerts-metrics-grid">
      ${metricCard(alertStatusFilter === 'history' ? 'Alertas no histórico' : (alertStatusFilter === 'all' ? 'Alertas no período' : 'Alertas em andamento'), alertas.length, alertStatusFilter === 'history' ? 'Inspeção concluída e problema resolvido ou não encontrado' : (alertStatusFilter === 'all' ? 'Eventos de todos os status' : 'Aguardam investigação ou resolução'), '!', 'scroll:alert-list-panel')}
      ${metricCard('Nível baixo', baixos, 'Alertas de menor prioridade', '·', 'alert-level:Baixo', alertLevelFilter === 'Baixo')}
      ${metricCard('Nível médio', medios, 'Alertas de prioridade intermediária', '?', 'alert-level:Medio', alertLevelFilter === 'Medio')}
      ${metricCard('Nível alto', altos, 'Alertas de alta prioridade', '?', 'alert-level:Alto', alertLevelFilter === 'Alto')}
      ${metricCard('Nível crítico', criticos, 'Alertas de maior prioridade', '?', 'alert-level:Critico', alertLevelFilter === 'Critico')}
    </div>
    ${alertLevelFilter ? `<p class="field-help active-filter-note">Filtro por nível: <strong>${escapeHtml(alertLevelFilter === 'Medio' ? 'Médio' : alertLevelFilter === 'Critico' ? 'Crítico' : alertLevelFilter)}</strong>. Clique novamente no indicador para mostrar todos os níveis.</p>` : ''}
    <section class="panel content-panel" id="alert-list-panel"><div class="panel-heading"><div><h2>${escapeHtml(alertLevelFilter ? `Alertas de nível ${alertLevelFilter === 'Medio' ? 'médio' : alertLevelFilter === 'Critico' ? 'crítico' : alertLevelFilter.toLowerCase()}` : statusTitle)}</h2><p>O alerta passa ao histórico depois da inspeção concluída e quando não há problema pendente de resolução.</p></div></div>
      ${rows.length ? `<div class="alert-list">${rows.join('')}</div>` : `<div class="empty-state">${alertLevelFilter ? 'Não há alertas deste nível nos filtros selecionados.' : (alertas.length === 0 ? 'Não há alertas para os filtros selecionados.' : (alertStatusFilter === 'history' ? 'Ainda não há alertas com inspeções encerradas.' : 'Não há alertas em andamento nas unidades acessíveis.'))}</div>`}
    </section>`);
  const monthFilter = document.getElementById('alerts-month-filter');
  const yearFilter = document.getElementById('alerts-year-filter');
  const statusFilter = document.getElementById('alerts-status-filter');
  const applyAlertFilters = () => {
    alertFilterMonth = monthFilter?.value || '';
    alertFilterYear = yearFilter?.value || '';
    alertStatusFilter = statusFilter?.value || 'pending';
    saveAlertFilters();
    renderApp('alertas');
  };
  [monthFilter, yearFilter, statusFilter].forEach((select) => select?.addEventListener('change', applyAlertFilters));
  document.getElementById('clear-alert-filters')?.addEventListener('click', () => {
    alertFilterMonth = '';
    alertFilterYear = '';
    alertStatusFilter = 'pending';
    alertLevelFilter = '';
    saveAlertFilters();
    renderApp('alertas');
  });

  document.querySelectorAll('[data-alert-details]').forEach((button) => button.addEventListener('click', () => {
    const row = alertas.find((item) => Number(item.id_alerta) === Number(button.dataset.alertDetails));
    if (row) showAlertDetails(row, button);
  }));

  if (canManageCases()) {
    bindRecordActions('alertas', async (id) => {
      const row = alertas.find((item) => Number(item.id_alerta) === id);
      if (!row) return;
      const body = await editRecordForm(`Editar alerta #${id}`, [
        { name: 'tipo_alerta', label: 'Tipo do alerta', type: 'text', value: row.tipo_alerta, required: true, maxlength: 50 },
        { name: 'descricao', label: 'Descrição do alerta', type: 'textarea', value: row.descricao || '', rows: 3 },
        { name: 'nivel', label: 'Nível', type: 'select', value: row.nivel, required: true, options: [
          { value: 'Baixo', label: 'Baixo' }, { value: 'Medio', label: 'Médio' },
          { value: 'Alto', label: 'Alto' }, { value: 'Critico', label: 'Crítico' }
        ] }
      ]);
      if (!body) return;
      const result = await api(`/api/alertas/${id}`, { method: 'PUT', body: JSON.stringify(body) });
      renderApp('alertas');
      setTimeout(() => showGlobalNotice(result.mensagem, 'success'), 80);
    }, '/api/alertas');
  }
}


function showAlertDetails(row, returnFocusTo) {
  const description = String(row.descricao || '').trim();
  const habitual = description.match(/habitual\s+([\d.,]+)\s*m³/i)?.[1];
  const increase = description.match(/aumento\s+(\d+(?:[.,]\d+)?)%/i)?.[1];
  const detail = (label, value) => value === null || value === undefined || value === ''
    ? '' : `<div class="alert-detail-item"><dt>${escapeHtml(label)}</dt><dd>${value}</dd></div>`;
  const textDetail = (label, value) => detail(label, escapeHtml(String(value)));
  const numberDetail = (label, value, suffix = '') => value === null || value === undefined || value === ''
    ? '' : detail(label, `${formatNumber(value)}${suffix ? ` ${escapeHtml(suffix)}` : ''}`);
  const backdrop = document.createElement('div');
  backdrop.className = 'edit-dialog-backdrop alert-detail-backdrop';
  backdrop.innerHTML = `<section class="edit-dialog alert-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="alert-detail-title" tabindex="-1">
    <div class="edit-dialog-heading"><div><p class="eyebrow">ALERTA #${Number(row.id_alerta)}</p><h2 id="alert-detail-title">Detalhes do alerta</h2></div><button type="button" class="edit-dialog-close" aria-label="Fechar detalhes">×</button></div>
    <div class="alert-detail-groups">
      <section class="alert-detail-group"><h3>Identificação</h3><dl>${textDetail('Tipo do alerta', row.tipo_alerta)}${textDetail('Unidade', row.nome_unidade)}${textDetail('Hidrômetro', row.nome_hidrometro || `Hidrômetro ${row.numero_serie}`)}${textDetail('Número de série', row.numero_serie)}${row.id_registro ? textDetail('Registro de consumo', `#${row.id_registro}`) : ''}${row.id_meta ? textDetail('Meta relacionada', `#${row.id_meta}`) : ''}${row.id_externo ? textDetail('Referência externa', row.id_externo) : ''}</dl></section>
      <section class="alert-detail-group"><h3>Informações do consumo</h3><dl>${numberDetail('Consumo registrado', row.consumo_periodo_m3, 'm³')}${habitual ? detail('Consumo habitual', `${escapeHtml(habitual)} m³`) : ''}${increase ? detail('Aumento sobre o habitual', `${escapeHtml(increase)}%`) : ''}${row.limite_consumo_m3 !== null && row.limite_consumo_m3 !== undefined ? numberDetail('Meta mensal', row.limite_consumo_m3, 'm³') : ''}</dl></section>
      <section class="alert-detail-group"><h3>Registro</h3><dl>${detail('Data e horário do alerta', formatDateTimeDisplay(row.data_hora))}${detail('Data e horário da leitura', formatDateTimeDisplay(row.data_hora_leitura))}${textDetail('Prioridade', row.nivel)}${detail('Descrição completa', `<span class="alert-detail-description">${escapeHtml(description || 'Sem descrição.')}</span>`)}</dl></section>
    </div>
  </section>`;
  document.body.appendChild(backdrop);
  const close = () => { backdrop.remove(); document.removeEventListener('keydown', onKeydown); returnFocusTo?.focus(); };
  const onKeydown = (event) => { if (event.key === 'Escape') close(); };
  backdrop.querySelector('.edit-dialog-close').addEventListener('click', close);
  backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(); });
  document.addEventListener('keydown', onKeydown);
  backdrop.querySelector('.alert-detail-dialog').focus();
}

async function renderInspecoes() {
  const [alertData, inspectionData] = await Promise.all([api('/api/alertas'), api('/api/inspecoes')]);
  const todosAlertas = alertData.alertas;
  const podeRegistrarInspecao = canManageCases();
  const alertasParaInspecao = todosAlertas;
  const todasInspecoes = inspectionData.inspecoes;
  const inspecoes = inspectionStatusFilter === 'Concluida'
    ? todasInspecoes.filter((item) => item.status === 'Concluida')
    : (inspectionStatusFilter === 'Cancelada'
      ? todasInspecoes.filter((item) => item.status === 'Cancelada')
      : (inspectionStatusFilter === 'all' ? todasInspecoes : todasInspecoes.filter((item) => !['Concluida', 'Cancelada'].includes(item.status))));
  const rows = inspecoes.map((item) => `<tr>
    <td><strong>#${Number(item.id_inspecao)}</strong></td>
    <td>#${Number(item.id_alerta)} — ${escapeHtml(item.tipo_alerta)}</td>
    <td>${escapeHtml(item.nome_unidade)}</td>
    <td>${escapeHtml(item.nome_responsavel)}</td>
    <td>${formatDateTimeDisplay(item.data_inspecao)}</td>
    <td>${escapeHtml(item.descricao)}</td>
    <td>${escapeHtml(item.resultado || '—')}</td>
    <td>${item.problema_identificado === null ? 'Ainda não verificado' : (Number(item.problema_identificado) ? (Number(item.problema_resolvido) === 1 ? 'Sim; resolvido' : 'Sim; não resolvido') : 'Não encontrado')}</td><td><span class="status-text ${item.status === 'Concluida' ? 'is-active' : ''}">${escapeHtml(item.status === 'Concluida' ? 'Concluída' : item.status)}</span></td>
    <td>${canManageCases() || Number(item.id_usuario_responsavel) === Number(currentUser.id_usuario) ? `<button type="button" class="button secondary row-action" data-inspection-edit="${Number(item.id_inspecao)}">Editar</button>` : '<span class="muted">Somente leitura</span>'}</td>
  </tr>`);
  const alertOptions = alertasParaInspecao.map((alert) =>
    `<option value="${Number(alert.id_alerta)}" data-unidade="${Number(alert.id_unidade)}">#${Number(alert.id_alerta)} — ${escapeHtml(alert.tipo_alerta)} (${escapeHtml(alert.nome_unidade)})</option>`
  ).join('');

  setContent('Inspeções', `
    <div class="page-intro"><div><h2>Inspeções e acompanhamento</h2><p class="muted">Atribua o operador e registre atividade, resultado e status do atendimento nesta tela.</p></div>
      <label class="history-toggle"><input type="checkbox" id="show-inspection-history" ${showInspectionHistory ? 'checked' : ''}> Mostrar inspeções concluídas/canceladas</label>
    </div>
    ${supportGuidance()}
    <div class="metrics-grid">
      ${metricCard('Alertas disponíveis', alertasParaInspecao.length, 'Eventos que podem receber uma inspeção', '◷', 'navigate:alertas')}
      ${metricCard('Inspeções exibidas', inspecoes.length, 'Registros conforme o filtro selecionado', '⌕', 'scroll:inspection-list-panel')}
      ${metricCard('Concluídas', todasInspecoes.filter((item) => item.status === 'Concluida').length, 'Registros de inspeção finalizados', '✓', 'inspection-status:Concluida', inspectionStatusFilter === 'Concluida')}
      ${metricCard('Canceladas', todasInspecoes.filter((item) => item.status === 'Cancelada').length, 'Registros cancelados', '—', 'inspection-status:Cancelada', inspectionStatusFilter === 'Cancelada')}
    </div>
      ${podeRegistrarInspecao ? `<section class="panel form-panel compact-panel"><div class="panel-heading"><div><h2>Registrar inspeção</h2><p>Selecione o alerta e informe o operador responsável pelo atendimento.</p></div></div>
      ${alertasParaInspecao.length ? `<form id="inspection-form" class="form-stack">
        <label>Alerta relacionado<select name="id_alerta" id="inspection-alert" required><option value="">Selecione um alerta</option>${alertOptions}</select></label>
        <label>Operador responsável<select name="id_usuario_responsavel" id="inspection-operator" required><option value="">Selecione primeiro um alerta</option></select><span class="field-help">Só aparecem operadores ativos associados à unidade do alerta.</span></label>
        <div class="form-grid"><label>Data<input name="data_inspecao" type="date" required value="${localDateInputValue()}"></label><label>Horário<input name="horario_inspecao" type="time" required value="${localTimeInputValue()}"></label><label>Status da inspeção<select name="status" required><option value="Agendada">Agendada</option><option value="Em andamento">Em andamento</option><option value="Concluida">Concluída</option><option value="Cancelada">Cancelada</option></select></label><label>Foi encontrado um problema?<select name="problema_identificado"><option value="">Ainda não verificado</option><option value="false">Não foi encontrado problema</option><option value="true">Sim, foi encontrado problema</option></select></label></div>
        <label>Descrição da inspeção<textarea name="descricao" rows="3" required placeholder="Descreva o que foi verificado ou o que precisa ser acompanhado."></textarea></label>
        <label>Problema resolvido?<select name="problema_resolvido"><option value="">Ainda não se aplica / não verificado</option><option value="false">Não, continua pendente</option><option value="true">Sim, foi resolvido</option></select></label><label>Resultado<textarea name="resultado" rows="2" placeholder="Obrigatório para concluir a inspeção."></textarea></label>
        <div class="form-actions"><button class="button primary" type="submit">Salvar inspeção</button></div>
      </form>` : `<div class="notice">Não há alertas registrados para as unidades acessíveis.</div>`}
    </section>` : ''}
    <section class="panel content-panel" id="inspection-list-panel"><div class="panel-heading"><div><h2>${inspectionStatusFilter === 'Concluida' ? 'Inspeções concluídas' : (inspectionStatusFilter === 'Cancelada' ? 'Inspeções canceladas' : (inspectionStatusFilter === 'all' ? 'Histórico de inspeções' : 'Inspeções em andamento'))}</h2><p>${inspecoes.length} registro(s) de inspeção disponível(is).</p></div></div>
      ${tableMarkup(['Código', 'Alerta', 'Unidade', 'Operador', 'Data', 'Atividade registrada', 'Resultado', 'Problema?', 'Status', 'Ações'], rows, inspectionStatusFilter === 'Concluida' ? 'Nenhuma inspeção concluída.' : (inspectionStatusFilter === 'Cancelada' ? 'Nenhuma inspeção cancelada.' : (inspectionStatusFilter === 'all' ? 'Nenhuma inspeção foi registrada ainda.' : 'Nenhuma inspeção em andamento. Ative a visualização do histórico para ver as concluídas.')), 'table-centered')}
    </section>`);

  const historyToggle = document.getElementById('show-inspection-history');
  if (historyToggle) historyToggle.checked = inspectionStatusFilter !== 'active';
  if (historyToggle) historyToggle.addEventListener('change', () => {
    showInspectionHistory = historyToggle.checked;
    inspectionStatusFilter = historyToggle.checked ? 'all' : 'active';
    renderApp('inspecoes');
  });

  const inspectionForm = document.getElementById('inspection-form');
  const inspectionAlertSelect = document.getElementById('inspection-alert');
  const inspectionOperatorSelect = document.getElementById('inspection-operator');
  async function refreshInspectionOperators() {
    if (!inspectionAlertSelect || !inspectionOperatorSelect) return;
    const alert = alertasParaInspecao.find((item) => Number(item.id_alerta) === Number(inspectionAlertSelect.value));
    if (!alert) {
      inspectionOperatorSelect.innerHTML = '<option value="">Selecione primeiro um alerta</option>';
      return;
    }
    inspectionOperatorSelect.innerHTML = '<option value="">Carregando operadores...</option>';
    try {
      const data = await api(`/api/operadores?id_unidade=${Number(alert.id_unidade)}`);
      inspectionOperatorSelect.innerHTML = '<option value="">Selecione o operador</option>' + data.operadores.map((operator) => `<option value="${Number(operator.id_usuario)}">${escapeHtml(operator.nome)}</option>`).join('');
      if (!data.operadores.length) inspectionOperatorSelect.innerHTML = '<option value="">Nenhum operador ativo associado a esta unidade</option>';
    } catch (error) {
      inspectionOperatorSelect.innerHTML = '<option value="">Não foi possível carregar operadores</option>';
      showGlobalNotice(error.message, 'error');
    }
  }
  if (inspectionAlertSelect) {
    inspectionAlertSelect.addEventListener('change', refreshInspectionOperators);
    if (inspectionAlertSelect.value) refreshInspectionOperators();
  }
  if (inspectionForm) inspectionForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(inspectionForm).entries());
    body.id_alerta = Number(body.id_alerta);
    body.id_usuario_responsavel = Number(body.id_usuario_responsavel);
    try {
      body.data_inspecao = combineDateAndTime(body.data_inspecao, body.horario_inspecao, 'da inspeção');
      delete body.horario_inspecao;
      const result = await api('/api/inspecoes', { method: 'POST', body: JSON.stringify(body) });
      await renderInspecoes();
      refreshAlertBadge();
      showPageNotice(result.mensagem, 'success');
    } catch (error) { showNotice(inspectionForm, error.message, 'error'); }
  });

  document.querySelectorAll('[data-inspection-edit]').forEach((button) => {
    button.addEventListener('click', async () => {
      try {
        const id = Number(button.dataset.inspectionEdit);
        const row = todasInspecoes.find((item) => Number(item.id_inspecao) === id);
        if (!row) return;
        const operatorData = await api(`/api/operadores?id_unidade=${Number(row.id_unidade)}`);
        await editRecordForm(`Editar inspeção #${id}`, [
          { name: 'id_usuario_responsavel', label: 'Operador responsável pela inspeção', type: 'select', value: row.id_usuario_responsavel, number: true, required: true, options: operatorData.operadores.map((operator) => ({ value: operator.id_usuario, label: operator.nome })) },
          { name: 'data_inspecao', label: 'Data', type: 'date', value: dateInputValue(row.data_inspecao), required: true },
          { name: 'horario_inspecao', label: 'Horário', type: 'time', value: timeInputValue(row.data_inspecao), required: true },
          { name: 'descricao', label: 'Descrição da inspeção', type: 'textarea', value: row.descricao, required: true },
          { name: 'resultado', label: 'Resultado (obrigatório para concluir)', type: 'textarea', value: row.resultado || '' },
          { name: 'problema_identificado', label: 'Foi encontrado um problema?', type: 'select', value: row.problema_identificado === null ? '' : (Number(row.problema_identificado) ? 'true' : 'false'), options: [{ value: '', label: 'Ainda não verificado' }, { value: 'false', label: 'Não foi encontrado problema' }, { value: 'true', label: 'Sim, foi encontrado problema' }] },
          { name: 'problema_resolvido', label: 'Problema resolvido?', type: 'select', value: row.problema_resolvido === null ? '' : (Number(row.problema_resolvido) ? 'true' : 'false'), options: [{ value: '', label: 'Ainda não se aplica / não verificado' }, { value: 'false', label: 'Não, continua pendente' }, { value: 'true', label: 'Sim, foi resolvido' }] },
          { name: 'status', label: 'Status', type: 'select', value: row.status, required: true, options: [
            { value: 'Agendada', label: 'Agendada' }, { value: 'Em andamento', label: 'Em andamento' }, { value: 'Concluida', label: 'Concluída' }, { value: 'Cancelada', label: 'Cancelada' }
          ] }
        ], { onSubmit: async (body) => {
          body.data_inspecao = combineDateAndTime(body.data_inspecao, body.horario_inspecao, 'da inspeção');
          delete body.horario_inspecao;
          const result = await api(`/api/inspecoes/${id}`, { method: 'PUT', body: JSON.stringify(body) });
          await renderInspecoes();
          refreshAlertBadge();
          showPageNotice(result.mensagem, 'success');
        } });
      } catch (error) { showGlobalNotice(error.message, 'error'); }
    });
  });


}

async function renderTarefas() {
  const manager = canManageCases();
  const requests = [api(`/api/tarefas?historico=${showTaskHistory ? '1' : '0'}`)];
  if (manager) requests.push(api('/api/unidades'));
  const [taskData, unitData] = await Promise.all(requests);
  const units = manager ? unitData.unidades : [];
  const unitOptions = units.map((unit) => `<option value="${Number(unit.id_unidade)}">${escapeHtml(unit.nome_unidade)}</option>`).join('');
  const rows = taskData.tarefas.map((task) => `<tr>
    <td><strong>${escapeHtml(task.titulo)}</strong>${task.descricao ? `<small>${escapeHtml(task.descricao)}</small>` : ''}</td>
    <td>${escapeHtml(task.nome_unidade)}</td><td>${escapeHtml(task.nome_responsavel)}</td>
    <td>${task.prazo ? formatDateTimeDisplay(task.prazo) : 'Sem prazo'}</td><td><span class="status-text ${task.status === 'Concluida' ? 'is-active' : ''}">${escapeHtml(task.status === 'Concluida' ? 'Concluída' : task.status)}</span></td>
    <td>${formatDateTimeDisplay(task.data_criacao)}</td><td>${escapeHtml(task.resultado_esperado)}</td><td>${escapeHtml(task.resultado || 'Ainda não informado')}</td>
    <td><button class="button secondary row-action" data-task-edit="${Number(task.id_tarefa)}">${manager ? 'Editar' : 'Atualizar'}</button></td>
  </tr>`);
  setContent('Tarefas', `
    <div class="page-intro"><div><h2>Tarefas operacionais</h2><p class="muted">Atividades manuais atribuídas a operadores de cada unidade.</p></div>
      <label class="history-toggle"><input type="checkbox" id="show-task-history" ${showTaskHistory ? 'checked' : ''}> Mostrar histórico de tarefas</label>
    </div>
    <div class="info-strip task-inspection-guidance"><span class="info-symbol">i</span><div><strong>Tarefa e inspeção têm objetivos diferentes</strong><p>Uma inspeção verifica uma situação e registra o que foi encontrado. Uma tarefa atribui uma atividade a alguém, com resultado esperado, prazo e andamento; ela pode existir sem estar ligada a um alerta.</p></div></div>
    ${supportGuidance()}
    ${manager ? `<section class="panel form-panel compact-panel"><div class="panel-heading"><div><h2>Nova tarefa</h2><p>O operador precisa estar ativo e associado à unidade escolhida.</p></div></div>${units.length ? `<form id="task-form" class="form-stack"><div class="form-grid"><label>Unidade<select name="id_unidade" id="task-unit" required>${unitOptions}</select></label><label>Operador responsável<select name="id_usuario_responsavel" id="task-operator" required><option value="">Carregando operadores…</option></select></label></div><label>Título<input name="titulo" maxlength="120" required></label><label>Descrição<textarea name="descricao" rows="3"></textarea></label><label>Resultado esperado<textarea name="resultado_esperado" rows="2" required></textarea></label><div class="form-grid"><label>Data do prazo<input type="date" name="prazo_data" required></label><label>Horário do prazo<input type="time" name="prazo_horario" required></label></div><div class="form-actions"><button class="button primary" type="submit">Criar e atribuir tarefa</button></div></form>` : '<div class="notice">Cadastre ou associe uma unidade antes de criar tarefas.</div>'}</section>` : ''}
    <section class="panel content-panel"><div class="panel-heading"><div><h2>Tarefas em Andamento</h2><p>${taskData.tarefas.length} tarefa(s) ${showTaskHistory ? 'no histórico' : 'em andamento'}.</p></div></div>
      ${tableMarkup(['Tarefa', 'Unidade', 'Responsável', 'Prazo', 'Status', 'Criada em', 'Resultado esperado', 'Resultado da execução', 'Ações'], rows, showTaskHistory ? 'Ainda não há tarefas concluídas ou canceladas.' : (manager ? 'Não há tarefas em andamento nas unidades acessíveis.' : 'Você não tem tarefas em andamento atribuídas.'), 'tasks-table table-centered')}
    </section>`);

  const historyToggle = document.getElementById('show-task-history');
  if (historyToggle) historyToggle.addEventListener('change', () => {
    showTaskHistory = historyToggle.checked;
    renderTarefas();
  });

  const form = document.getElementById('task-form');
  if (form) {
    const unitSelect = document.getElementById('task-unit');
    const operatorSelect = document.getElementById('task-operator');
    const loadOperators = async () => {
      try {
        const result = await api(`/api/operadores?id_unidade=${Number(unitSelect.value)}`);
        operatorSelect.innerHTML = result.operadores.length ? result.operadores.map((operator) => `<option value="${Number(operator.id_usuario)}">${escapeHtml(operator.nome)}</option>`).join('') : '<option value="">Nenhum operador ativo associado</option>';
      } catch (error) { operatorSelect.innerHTML = `<option value="">${escapeHtml(error.message)}</option>`; }
    };
    unitSelect.addEventListener('change', loadOperators);
    await loadOperators();
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const body = Object.fromEntries(new FormData(form).entries());
      body.id_unidade = Number(body.id_unidade);
      body.id_usuario_responsavel = Number(body.id_usuario_responsavel);
      try {
        body.prazo = combineDateAndTime(body.prazo_data, body.prazo_horario, 'do prazo');
        delete body.prazo_data;
        delete body.prazo_horario;
        const result = await api('/api/tarefas', { method: 'POST', body: JSON.stringify(body) });
        await renderTarefas();
        showGlobalNotice(result.mensagem, 'success');
      } catch (error) { showNotice(form, error.message, 'error'); }
    });
  }
  document.querySelectorAll('[data-task-edit]').forEach((button) => button.addEventListener('click', async () => {
    const task = taskData.tarefas.find((item) => Number(item.id_tarefa) === Number(button.dataset.taskEdit));
    if (!task) return;
    try {
      let fields;
      if (manager) {
        const operatorData = await api(`/api/operadores?id_unidade=${Number(task.id_unidade)}`);
        fields = [
          { name: 'titulo', label: 'Título', type: 'text', value: task.titulo, required: true, maxlength: 120 },
          { name: 'descricao', label: 'Descrição', type: 'textarea', value: task.descricao || '' },
          { name: 'resultado_esperado', label: 'Resultado esperado', type: 'textarea', value: task.resultado_esperado || '', required: true },
          { name: 'prazo_data', label: 'Data do prazo', type: 'date', value: dateInputValue(task.prazo), required: true },
          { name: 'prazo_horario', label: 'Horário do prazo', type: 'time', value: timeInputValue(task.prazo), required: true },
          { name: 'id_usuario_responsavel', label: 'Operador responsável', type: 'select', value: task.id_usuario_responsavel, number: true, required: true, options: operatorData.operadores.map((item) => ({ value: item.id_usuario, label: item.nome })) },
          { name: 'status', label: 'Status', type: 'select', value: task.status, required: true, options: ['Pendente', 'Em andamento', 'Concluida', 'Cancelada'].map((status) => ({ value: status, label: status === 'Concluida' ? 'Concluída' : status })) },
          { name: 'resultado', label: 'Resultado da execução', type: 'textarea', value: task.resultado || '' }
        ];
      } else {
        fields = [
          { name: 'status', label: 'Status', type: 'select', value: task.status, required: true, options: ['Pendente', 'Em andamento', 'Concluida'].map((status) => ({ value: status, label: status === 'Concluida' ? 'Concluída' : status })) },
          { name: 'resultado', label: 'Resultado da execução', type: 'textarea', value: task.resultado || '' }
        ];
      }
      await editRecordForm(`Tarefa #${task.id_tarefa}`, fields, { onSubmit: async (body) => {
        if (manager) {
          body.prazo = combineDateAndTime(body.prazo_data, body.prazo_horario, 'do prazo');
          delete body.prazo_data;
          delete body.prazo_horario;
        }
        const result = await api(`/api/tarefas/${Number(task.id_tarefa)}`, { method: 'PUT', body: JSON.stringify(body) });
        await renderTarefas();
        showGlobalNotice(result.mensagem, 'success');
      } });
    } catch (error) { showGlobalNotice(error.message, 'error'); }
  }));
}

function showMeterExampleDialog(returnFocusTo) {
  const backdrop = document.createElement('div');
  backdrop.className = 'edit-dialog-backdrop meter-example-backdrop';
  backdrop.innerHTML = `<section class="edit-dialog meter-example-dialog" role="dialog" aria-modal="true" aria-labelledby="meter-example-title" tabindex="-1">
    <div class="edit-dialog-heading"><div><p class="eyebrow">AJUDA PARA O CADASTRO</p><h2 id="meter-example-title">Onde encontrar o número de série?</h2><p>Escolha o tipo de hidrômetro para ver um exemplo ampliado.</p></div><button type="button" class="edit-dialog-close" aria-label="Fechar exemplos">×</button></div>
    <div class="meter-example-content" aria-live="polite"></div>
  </section>`;
  document.body.appendChild(backdrop);
  const dialog = backdrop.querySelector('.meter-example-dialog');
  const content = backdrop.querySelector('.meter-example-content');
  const close = () => {
    backdrop.remove();
    document.removeEventListener('keydown', onKeydown);
    returnFocusTo?.focus();
  };
  const onKeydown = (event) => { if (event.key === 'Escape') close(); };
  const showChoices = () => {
    content.innerHTML = `<div class="meter-example-choices"><button type="button" class="button secondary" data-meter-model="convencional"><span aria-hidden="true">💧</span><strong>Hidrômetro convencional</strong><small>Mostra o número gravado no corpo do equipamento.</small></button><button type="button" class="button secondary" data-meter-model="inteligente"><span aria-hidden="true">📶</span><strong>Hidrômetro inteligente</strong><small>Mostra o número impresso acima do visor.</small></button></div>`;
  };
  const showModel = (model) => {
    const smart = model === 'inteligente';
    const title = smart ? 'Hidrômetro inteligente' : 'Hidrômetro convencional';
    const image = smart ? '/hidrometro-inteligente.svg' : '/hidrometro-convencional.svg';
    const alt = smart
      ? 'Ilustração de hidrômetro inteligente; o número de série fica na linha acima do visor.'
      : 'Ilustração de hidrômetro convencional; o número de série aparece gravado no corpo do equipamento.';
    content.innerHTML = `<div class="meter-example-view"><button type="button" class="text-button meter-example-back" data-meter-back>← Escolher outro modelo</button><h3>${title}</h3><figure><img src="${image}" alt="${alt}" decoding="async"><figcaption>Procure a sequência destacada. Ela identifica o aparelho e pode aparecer como Nº, Série, Serial ou S/N.</figcaption></figure></div>`;
  };
  showChoices();
  backdrop.querySelector('.edit-dialog-close').addEventListener('click', close);
  backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(); });
  content.addEventListener('click', (event) => {
    const model = event.target.closest('[data-meter-model]')?.dataset.meterModel;
    if (model) showModel(model);
    if (event.target.closest('[data-meter-back]')) showChoices();
  });
  document.addEventListener('keydown', onKeydown);
  dialog.focus();
}

function supportGuidance() {
  return `<section class="support-guidance panel" aria-labelledby="support-guidance-title">
    <div class="support-guidance-heading"><span class="support-guidance-icon" aria-hidden="true">🧑‍🔧</span><div><h2 id="support-guidance-title">Sem alguém para fazer a verificação?</h2><p>Se não houver uma pessoa preparada no local, peça ajuda para o tipo certo de problema.</p></div></div>
    <p>Para problemas em instalações internas, procure um profissional qualificado. Para a rede da rua ou equipamentos da empresa de água, fale com a prestadora responsável.</p>
    <div class="support-provider-note"><strong>Como encontrar a prestadora</strong><p>Veja na conta de água ou no site oficial da prefeitura. Os dados de demonstração da Aqualyse não mostram qual empresa atende cada endereço.</p></div>
    <h3>Cuidados importantes</h3>
    <ul><li><strong>Não abra o hidrômetro nem rompa o lacre.</strong> O equipamento pode ser da empresa de água.</li><li><strong>Não faça reparos sem preparo.</strong> Mantenha distância de aparelhos elétricos quando houver água por perto.</li><li><strong>Não entre em caixas, galerias ou espaços fechados</strong> para procurar vazamentos.</li><li><strong>Só feche o registro geral</strong> se ele estiver ao alcance e for seguro fazer isso.</li><li><strong>Peça ajuda especializada.</strong> Um encanador pode verificar a instalação interna; a prestadora cuida da rede pública e dos equipamentos dela.</li></ul>
    <p class="support-guidance-note">ℹ️ São orientações gerais. A Aqualyse não consegue localizar fisicamente a origem de um vazamento.</p>
  </section>`;
}

function renderSobre() {
  setContent('Sobre', `<div class="page-intro"><div><h2>Sobre a Aqualyse</h2><p class="muted">Uma plataforma acadêmica para acompanhar o consumo de água e organizar a resposta da equipe.</p></div></div>
    <div class="about-grid">
      <section class="panel about-card about-feature-card">
        <div class="about-feature-heading"><span class="about-feature-icon" aria-hidden="true">💧</span><div><p class="eyebrow">ACOMPANHAMENTO</p><h3>O que a plataforma faz</h3></div></div>
        <p>A Aqualyse reúne informações sobre o consumo de água para que uma equipe consiga observar mudanças e decidir o que verificar.</p>
        <ul><li>Registra e compara leituras de hidrômetros por unidade e por mês.</li><li>Mostra metas, histórico e alertas em telas de consulta.</li><li>Ajuda a distribuir inspeções e tarefas e guardar os resultados.</li></ul>
        <div class="about-feature-note">🧭 Os dados ficam organizados no banco MySQL para consulta e demonstração.</div>
      </section>
      <section class="panel about-card about-feature-card">
        <div class="about-feature-heading"><span class="about-feature-icon alert-about-icon" aria-hidden="true">🔔</span><div><p class="eyebrow">SINAIS PARA CONFERIR</p><h3>Como os alertas funcionam</h3></div></div>
        <p>O sistema compara as leituras com a meta e com o consumo recente. Quando encontra uma mudança que merece atenção, cria um aviso para a equipe investigar.</p>
        <ol class="about-alert-steps"><li><strong>O aviso aponta o que mudou.</strong> Pode ser proximidade da meta, meta excedida ou um pico de consumo.</li><li><strong>A equipe verifica.</strong> Uma inspeção registra o que foi observado no local.</li><li><strong>O histórico é atualizado.</strong> O aviso sai dos pendentes quando a inspeção termina e qualquer problema encontrado é marcado como resolvido.</li></ol>
        <div class="about-feature-note">ℹ️ Um aviso sozinho não confirma que exista vazamento.</div>
      </section>
      <section class="panel about-card about-feature-card">
        <div class="about-feature-heading"><span class="about-feature-icon project-about-icon" aria-hidden="true">🎓</span><div><p class="eyebrow">TRABALHO ACADÊMICO</p><h3>Projeto demonstrativo</h3></div></div>
        <p>A Aqualyse foi criada como projeto acadêmico para a matéria de Banco de Dados. O objetivo é mostrar como informações de consumo podem ser organizadas e consultadas em uma plataforma.</p>
        <ul><li>Empresas, unidades, hidrômetros e leituras da demonstração usam dados fictícios.</li><li>O sistema não lê hidrômetros físicos nem consulta uma prestadora de água.</li><li>Alertas, tarefas, inspeções e notificações servem para demonstrar os fluxos do projeto.</li></ul>
        <div class="about-feature-note">📘 Use os dados apenas para apresentação e aprendizagem; eles não representam medições reais.</div>
      </section>
    </div><footer class="academic-footer">Aqualyse · projeto acadêmico de Banco de Dados · dados demonstrativos</footer>`);
}


function showNotice(form, message, type) {
  const old = form.querySelector('.notice');
  if (old) old.remove();
  form.insertAdjacentHTML('afterbegin', `<div class="notice ${type === 'success' ? 'success-notice' : 'error-notice'}">${escapeHtml(message)}</div>`);
}

function showGlobalNotice(message, type) {
  const existing = document.querySelector('.global-toast');
  if (existing) existing.remove();
  const node = document.createElement('div');
  node.className = `global-toast ${type === 'success' ? 'success-notice' : (type === 'alert' ? 'alert-notice' : 'error-notice')}`;
  node.textContent = message;
  document.body.appendChild(node);
  window.setTimeout(() => node.remove(), type === 'alert' ? 9000 : 5000);
}

function showPageNotice(message, type) {
  showGlobalNotice(message, type);
}

async function initialize() {
  try {
    await api('/api/health');
    const session = await api('/api/auth/me');
    currentUser = session.usuario;
    renderApp();
  } catch (error) {
    if (error.status === 401) {
      showLogin();
      return;
    }
    showLogin(error.message || 'Não foi possível conectar à Aqualyse.');
  }
}

initialize();
