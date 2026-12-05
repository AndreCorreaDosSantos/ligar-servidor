/* App "Ligar Servidor": fala com o ESP32 pelo broker MQTT. */
(function () {
  'use strict';

  const CHAVE_CFG = 'ligar-servidor:cfg';
  const VERSAO_APP = 9;
  const NOMES_ESTADO = { ligado: 'Servidor ligado', desligado: 'Servidor desligado', ligando: 'Ligando…', desligando: 'Desligando…' };
  const $ = (id) => document.getElementById(id);

  const el = {
    chip: $('chip-broker'), principal: $('tela-principal'), info: $('info'),
    avancado: $('avancado'), atividade: $('atividade'), telaConfig: $('tela-config'),
    status: $('status'), estado: $('estado'), detalhe: $('detalhe'), btnLigar: $('btn-ligar'),
    iEsp: $('i-esp'), iRssi: $('i-rssi'), iVisto: $('i-visto'), iSrv: $('i-srv'), registro: $('registro'),
    btnStatus: $('btn-status'), btnForcar: $('btn-forcar'), btnLink: $('btn-link'),
    btnTestar: $('btn-testar'), btnProcurar: $('btn-procurar'), btnForcarDesligar: $('btn-forcar-desligar'), btnDesligar: $('btn-desligar'), diag: $('diag'), optAnimar: $('opt-animar'), optAnimarLinha: $('opt-animar-linha'),
    btnConfig: $('btn-config'), form: $('form-config'), btnCancelar: $('btn-cancelar'),
    toast: $('toast'),
  };

  let cfg = null;
  let cliente = null;
  let tentativas = 0;
  let timerReconexao = null;
  const s = {
    broker: 'desconectado',     // desconectado | conectando | ok | erro
    erroBroker: '',
    esp: null,                  // 'online' | 'offline' | null
    estado: null,               // último JSON de PREFIXO/estado
    recebidoEm: 0,              // Date.now() em que o estado chegou
    aguardando: new Map(),      // id -> { acao, timer }
  };

  // ------------------------------------------------------------ config ----
  function b64urlCodificar(obj) {
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    let bin = '';
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64urlDecodificar(txt) {
    const bin = atob(txt.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  function cfgValida(c) {
    return c && /^wss?:\/\//.test(c.url || '') && c.usuario && c.senha && c.prefixo;
  }
  function carregarCfg() {
    // Link de configuração: ...#cfg=<base64url>. O "#" nunca vai para servidor nenhum.
    const m = location.hash.match(/^#cfg=([A-Za-z0-9_-]+)$/);
    if (m) {
      try {
        const c = b64urlDecodificar(m[1]);
        if (cfgValida(c)) localStorage.setItem(CHAVE_CFG, JSON.stringify(c));
      } catch (_) { /* link inválido: ignora */ }
      history.replaceState(null, '', location.pathname + location.search);
    }
    try {
      const c = JSON.parse(localStorage.getItem(CHAVE_CFG) || 'null');
      return cfgValida(c) ? c : null;
    } catch (_) { return null; }
  }
  const topico = (nome) => cfg.prefixo + '/' + nome;

  // ------------------------------------------------------------- broker ---
  function conectar() {
    clearTimeout(timerReconexao);
    if (!cfg) return;
    if (cliente) { cliente._ignorar = true; cliente.desconectar(); }
    const c = new MiniMQTT({ url: cfg.url, usuario: cfg.usuario, senha: cfg.senha, keepalive: 30 });
    cliente = c;
    s.broker = 'conectando';
    render();

    c.on('mensagem', aoReceber);
    c.on('desconectado', () => {
      if (c._ignorar || c !== cliente) return;
      s.broker = 'erro';
      s.erroBroker = 'Conexão perdida';
      render();
      agendarReconexao();
    });

    c.conectar()
      .then(() => c.inscrever([topico('esp'), topico('estado'), topico('resposta')], 1))
      .then(() => {
        if (c !== cliente) return;
        tentativas = 0;
        s.broker = 'ok';
        s.erroBroker = '';
        render();
      })
      .catch((erro) => {
        if (c._ignorar || c !== cliente) return;
        s.broker = 'erro';
        s.erroBroker = erro.message;
        render();
        if (/senha|autorizado/i.test(erro.message)) registrar('Broker: ' + erro.message);
        agendarReconexao();
      });
  }

  function agendarReconexao() {
    clearTimeout(timerReconexao);
    const espera = Math.min(30000, 2000 * 2 ** Math.min(tentativas, 4));
    tentativas++;
    timerReconexao = setTimeout(conectar, espera);
  }

  // ---------------------------------------------------------- animações ---
  // Reinicia uma animação CSS: tira a classe, força o reflow e põe de novo.
  function animar(elemento, classe, duracaoMs) {
    elemento.classList.remove(classe);
    void elemento.offsetWidth;
    elemento.classList.add(classe);
    clearTimeout(elemento['_t_' + classe]);
    elemento['_t_' + classe] = setTimeout(() => elemento.classList.remove(classe), duracaoMs);
  }
  const vibrar = (padrao) => { try { navigator.vibrate && navigator.vibrate(padrao); } catch (_) { /* nada */ } };
  // As animações acontecem no botão redondo que foi tocado.
  function animarDisparo(qual) {
    animar(qual === 'desligar' ? el.btnDesligar : el.btnLigar, 'disparo', 1700);
    vibrar(35);
  }
  function animarApagou() { animar(el.btnDesligar, 'apagou', 1400); vibrar([80, 60, 40]); }
  function animarFalha() { animar(el.status, 'tremer', 500); vibrar([30, 60, 30]); }
  // Tocou em "ligar" com o servidor já ligado: ondas verdes, coração batendo e brilho.
  function animarJaLigado() { animar(el.btnLigar, 'jaligado', 1600); vibrar([25, 50, 25]); }
  // Tocou em "desligar" com o servidor já desligado: o botão vermelho sacode.
  function animarJaDesligado() { animar(el.btnDesligar, 'cutucar', 500); vibrar([25, 50, 25]); }
  // ------------------------------------------- teste de animação (demo) ---
  let demo = null;
  function testarAnimacao() {
    if (demo) return;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    const passo = (estado, enviando) => { demo = { estado, enviando }; render(); };
    passo('desligado', false);
    setTimeout(() => { passo('desligado', true); animarDisparo('ligar'); }, 500);
    setTimeout(() => passo('ligando', false), 1700);
    setTimeout(() => { passo('ligado', false); ultimaComemoracao = 0; animarSucesso(); }, 5200);
    setTimeout(() => { demo = null; render(); }, 7600);
  }

  // Diagnóstico + opção de animar mesmo com "reduzir animações" do celular.
  const CHAVE_ANIMAR = 'ligar-servidor:animar-sempre';
  const movimentoReduzido = window.matchMedia('(prefers-reduced-motion: reduce)');
  function aplicarPreferenciaAnimacao() {
    const sempre = localStorage.getItem(CHAVE_ANIMAR) === '1';
    document.documentElement.classList.toggle('animar-sempre', sempre);
    el.optAnimar.checked = sempre;
    el.optAnimarLinha.hidden = !movimentoReduzido.matches;
    el.diag.textContent = 'Versão ' + VERSAO_APP + ' · animações do celular: ' +
      (movimentoReduzido.matches ? (sempre ? 'reduzidas (o app anima mesmo assim)' : 'REDUZIDAS — o app não anima') : 'normais');
  }

  let ultimaComemoracao = 0;
  function animarSucesso() {
    if (Date.now() - ultimaComemoracao < 5000) return;   // estado + resposta chegam juntos
    ultimaComemoracao = Date.now();
    animar(el.btnLigar, 'sucesso', 1500);
    vibrar([60, 50, 120]);
  }
  const RESULTADOS_FALHA = ['recusado', 'erro', 'aguarde', 'ja_ligado', 'ja_desligado', 'desconhecido', 'sem_resposta', 'nao_desligou'];

  function aoReceber(t, msg) {
    if (t === topico('esp')) {
      s.esp = msg.trim();
    } else if (t === topico('estado')) {
      const antes = s.estado && s.estado.servidor;
      try { s.estado = JSON.parse(msg); s.recebidoEm = Date.now(); } catch (_) { /* nada */ }
      if (antes === 'ligando' && s.estado && s.estado.servidor === 'ligado') animarSucesso();
      if (antes === 'desligando' && s.estado && s.estado.servidor === 'desligado') animarApagou();
    } else if (t === topico('resposta')) {
      let r;
      try { r = JSON.parse(msg); } catch (_) { return; }
      if (r.servidor && s.estado) s.estado.servidor = r.servidor;
      const pend = r.id && s.aguardando.get(r.id);
      if (pend && r.resultado === 'verificando') {
        // O ESP32 está varrendo a rede atrás do servidor: espera mais (até 45 s).
        clearTimeout(pend.timer);
        pend.timer = setTimeout(() => semResposta(r.id, pend.acao), 45000);
        mostrar(r.msg || 'Procurando o servidor na rede…');
      } else if (pend) {
        clearTimeout(pend.timer);
        s.aguardando.delete(r.id);
        mostrar(r.msg || r.resultado);
        if (RESULTADOS_FALHA.includes(r.resultado)) animarFalha();
      } else if (!r.id && ['ligou', 'sem_resposta', 'desligou', 'nao_desligou'].includes(r.resultado)) {
        mostrar(r.msg);
        if (r.resultado === 'ligou') animarSucesso();
        else if (r.resultado === 'desligou') animarApagou();
        else animarFalha();
      }
      registrar(r.msg || r.resultado);
    }
    render();
  }

  function semResposta(id, acao) {
    s.aguardando.delete(id);
    mostrar('O ESP32 não respondeu. Ele está ligado e no Wi-Fi?');
    registrar('Sem resposta do ESP32 (' + acao + ')');
    animarFalha();
    render();
  }

  function enviar(acao) {
    if (!cliente || s.broker !== 'ok') { mostrar('Sem conexão com o broker.'); return; }
    const id = Math.random().toString(36).slice(2, 10);
    const cmd = { acao, id, ts: Math.floor(Date.now() / 1000), origem: 'app' };
    const timer = setTimeout(() => semResposta(id, acao), 15000);
    s.aguardando.set(id, { acao, timer });
    if (acao === 'ligar' || acao === 'forcar') animarDisparo('ligar');
    if (acao === 'desligar' || acao === 'forcar_desligar') animarDisparo('desligar');
    render();
    cliente.publicar(topico('cmd'), JSON.stringify(cmd), { qos: 1, reter: false })
      .catch((erro) => {
        clearTimeout(timer);
        s.aguardando.delete(id);
        mostrar('Falha ao enviar: ' + erro.message);
        animarFalha();
        render();
      });
  }

  // ------------------------------------------------------------- tela ----
  function tempoRelativo(seg) {
    if (seg < 5) return 'agora';
    if (seg < 60) return 'há ' + Math.round(seg) + ' s';
    if (seg < 3600) return 'há ' + Math.round(seg / 60) + ' min';
    if (seg < 86400) return 'há ' + Math.round(seg / 3600) + ' h';
    return 'há ' + Math.round(seg / 86400) + ' d';
  }
  function hora(epoch) {
    return new Date(epoch * 1000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }
  function idadeEstadoS() {
    if (!s.estado) return Infinity;
    const agora = Date.now() / 1000;
    // Usa o horário do ESP32 se ele estiver certo; senão, quando chegou aqui.
    if (s.estado.ts > 1700000000) return Math.max(0, agora - s.estado.ts);
    return (Date.now() - s.recebidoEm) / 1000;
  }
  function esperaRestanteS() {
    if (!s.estado || !s.estado.espera) return 0;
    return Math.max(0, Math.ceil(s.estado.espera - (Date.now() - s.recebidoEm) / 1000));
  }

  function render() {
    const temCfg = !!cfg;
    el.telaConfig.hidden = temCfg && !el.telaConfig.dataset.editando;
    const mostrarApp = temCfg && el.telaConfig.hidden;
    [el.principal, el.info, el.avancado, el.atividade].forEach((x) => { x.hidden = !mostrarApp; });

    const textoBroker = { desconectado: 'desconectado', conectando: 'conectando…', ok: 'conectado', erro: 'sem conexão' };
    el.chip.dataset.s = s.broker;
    el.chip.textContent = textoBroker[s.broker];
    el.chip.title = s.erroBroker || '';
    if (!mostrarApp) return;

    const idade = idadeEstadoS();
    const espOnline = s.esp === 'online' && idade < 180;
    const servidor = s.estado ? s.estado.servidor : 'desconhecido';
    const esperando = s.aguardando.size > 0;
    const espera = esperaRestanteS();

    let estadoTxt, detalheTxt = '', visual = servidor;
    if (s.broker !== 'ok') {
      estadoTxt = s.broker === 'conectando' ? 'Conectando…' : 'Sem conexão';
      detalheTxt = s.erroBroker || 'Tentando falar com o broker MQTT';
      visual = 'desconhecido';
    } else if (!s.estado && s.esp === null) {
      estadoTxt = 'Aguardando o ESP32…';
      detalheTxt = 'Nenhuma notícia dele ainda neste broker';
      visual = 'desconhecido';
    } else if (!espOnline) {
      estadoTxt = 'ESP32 offline';
      detalheTxt = s.estado ? 'Última notícia ' + tempoRelativo(idade) : '';
      visual = 'desconhecido';
    } else {
      estadoTxt = NOMES_ESTADO[servidor] || 'Verificando…';
      if (s.estado.desde > 1700000000) detalheTxt = 'desde ' + hora(s.estado.desde);
    }
    if (demo) {
      // "Testar animação": só desenha, não manda nada para o ESP32.
      visual = demo.estado;
      estadoTxt = NOMES_ESTADO[demo.estado];
      detalheTxt = 'Teste de animação: nenhum comando foi enviado';
    }
    el.status.dataset.s = visual;
    el.estado.textContent = estadoTxt;
    el.detalhe.textContent = detalheTxt;

    // Dois botões redondos. Cada um sabe se pode agir agora; se não, guarda o motivo
    // (mostrado com uma animação quando o botão é tocado).
    motivoLigar = ''; motivoDesligar = '';
    if (demo) motivoLigar = motivoDesligar = 'Teste de animação em andamento';
    else if (s.broker !== 'ok') motivoLigar = motivoDesligar = 'Sem conexão com o broker';
    else if (!espOnline) motivoLigar = motivoDesligar = 'O ESP32 está offline';
    else if (s.estado && s.estado.pino_ok === false) motivoLigar = motivoDesligar = 'Pino do botão não configurado no ESP32';
    else if (esperando) motivoLigar = motivoDesligar = 'Enviando o comando…';
    else if (servidor === 'ligando') motivoLigar = motivoDesligar = 'O servidor está ligando…';
    else if (servidor === 'desligando') motivoLigar = motivoDesligar = 'O servidor está desligando…';
    else {
      const aguarde = espera > 0 ? 'Aguarde ' + espera + ' s para apertar de novo' : '';
      motivoLigar = servidor === 'ligado' ? 'ja-ligado' : aguarde;
      motivoDesligar = servidor === 'desligado' ? 'ja-desligado' : aguarde;
    }
    el.btnLigar.setAttribute('aria-disabled', motivoLigar ? 'true' : 'false');
    el.btnDesligar.setAttribute('aria-disabled', motivoDesligar ? 'true' : 'false');
    el.status.classList.toggle('enviando', esperando || !!(demo && demo.enviando));
    el.status.classList.toggle('indisponivel', !demo && (s.broker !== 'ok' || !espOnline || (s.estado && s.estado.pino_ok === false)));

    const podeComandar = s.broker === 'ok' && espOnline && !esperando;
    el.btnStatus.disabled = !podeComandar;
    el.btnProcurar.disabled = !podeComandar;
    el.btnForcar.disabled = !podeComandar || espera > 0;
    el.btnForcarDesligar.disabled = !podeComandar;

    el.iEsp.textContent = s.esp === null ? '—' : (espOnline ? 'online' : 'offline') +
      (s.estado && s.estado.fw ? ' · v' + s.estado.fw : '');
    el.iRssi.textContent = s.estado && s.estado.rssi ? s.estado.rssi + ' dBm (' + qualidade(s.estado.rssi) + ')' : '—';
    el.iVisto.textContent = s.estado ? tempoRelativo(idade) : '—';
    el.iSrv.textContent = s.estado && s.estado.srv_ip ? s.estado.srv_ip : '—';
  }
  function qualidade(rssi) {
    if (rssi >= -60) return 'ótimo';
    if (rssi >= -70) return 'bom';
    if (rssi >= -80) return 'fraco';
    return 'ruim';
  }

  let timerToast = null;
  function mostrar(txt) {
    el.toast.textContent = txt;
    el.toast.classList.add('ver');
    clearTimeout(timerToast);
    timerToast = setTimeout(() => el.toast.classList.remove('ver'), 4500);
  }
  function registrar(txt) {
    const li = document.createElement('li');
    const t = document.createElement('time');
    t.textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const span = document.createElement('span');
    span.textContent = txt;
    li.append(t, span);
    el.registro.prepend(li);
    while (el.registro.children.length > 12) el.registro.lastChild.remove();
  }

  // ------------------------------------------------------------ eventos ---
  // Os botões não usam "disabled": botão desabilitado não recebe toque, e aí não
  // dá para animar nem explicar por que ele não age. Usam aria-disabled + motivo.
  let motivoLigar = '', motivoDesligar = '';
  el.btnLigar.addEventListener('click', () => {
    if (!motivoLigar) { enviar('ligar'); return; }
    if (motivoLigar === 'ja-ligado') { animarJaLigado(); mostrar('O servidor já está ligado ✓'); return; }
    animarFalha();
    mostrar(motivoLigar);
  });
  el.btnDesligar.addEventListener('click', () => {
    if (!motivoDesligar) {
      const ok = confirm('Desligar o servidor agora?\n\nÉ um desligamento normal: o sistema fecha os programas e desliga sozinho.');
      if (ok) enviar('desligar');
      return;
    }
    if (motivoDesligar === 'ja-desligado') { animarJaDesligado(); mostrar('O servidor já está desligado'); return; }
    animarFalha();
    mostrar(motivoDesligar);
  });
  el.btnStatus.addEventListener('click', () => enviar('status'));
  // Varredura completa da rede na hora (o ESP32 só olha a rede, não mexe no relé).
  el.btnProcurar.addEventListener('click', () => enviar('procurar'));
  el.btnTestar.addEventListener('click', testarAnimacao);
  el.optAnimar.addEventListener('change', () => {
    localStorage.setItem(CHAVE_ANIMAR, el.optAnimar.checked ? '1' : '0');
    aplicarPreferenciaAnimacao();
  });
  if (movimentoReduzido.addEventListener) movimentoReduzido.addEventListener('change', aplicarPreferenciaAnimacao);
  el.btnForcarDesligar.addEventListener('click', () => {
    const ok = confirm('FORÇAR DESLIGAMENTO?\n\nO ESP32 vai segurar o botão power por 6 segundos: a placa-mãe CORTA A ENERGIA na hora, '
      + 'sem fechar os programas (como tirar da tomada). Pode corromper dados.\n\nUse só se o "Desligar servidor" não funcionar.');
    if (ok) enviar('forcar_desligar');
  });
  el.btnForcar.addEventListener('click', () => {
    const ligado = s.estado && s.estado.servidor === 'ligado';
    const aviso = ligado
      ? 'O app acha que o servidor está LIGADO. Apertar o botão vai fazer ele DESLIGAR. Continuar?'
      : 'Vai apertar o botão power sem checar o estado. Se o servidor estiver ligado, ele desliga. Continuar?';
    if (confirm(aviso)) enviar('forcar');
  });
  el.btnLink.addEventListener('click', async () => {
    const link = location.origin + location.pathname + '#cfg=' + b64urlCodificar(cfg);
    try {
      await navigator.clipboard.writeText(link);
      mostrar('Link copiado. Ele contém a senha: mande só para você mesmo.');
    } catch (_) {
      prompt('Copie o link (contém a senha):', link);
    }
  });
  el.btnConfig.addEventListener('click', () => abrirConfig(true));
  el.btnCancelar.addEventListener('click', () => { delete el.telaConfig.dataset.editando; render(); });

  function abrirConfig(editando) {
    if (editando) el.telaConfig.dataset.editando = '1';
    el.btnCancelar.hidden = !cfg;
    if (cfg) for (const k of ['url', 'usuario', 'senha', 'prefixo']) el.form.elements[k].value = cfg[k];
    render();
  }
  el.form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const f = el.form.elements;
    const novo = {
      url: f.url.value.trim(), usuario: f.usuario.value.trim(),
      senha: f.senha.value, prefixo: f.prefixo.value.trim().replace(/\/+$/, ''),
    };
    if (!cfgValida(novo)) { mostrar('Confira os campos: o endereço começa com wss://'); return; }
    localStorage.setItem(CHAVE_CFG, JSON.stringify(novo));
    cfg = novo;
    delete el.telaConfig.dataset.editando;
    s.esp = null; s.estado = null;
    tentativas = 0;
    conectar();
  });

  // Volta a conectar logo quando o app reabre ou a internet volta.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && cfg && s.broker !== 'ok' && s.broker !== 'conectando') {
      tentativas = 0; conectar();
    }
  });
  window.addEventListener('online', () => { if (cfg && s.broker !== 'ok') { tentativas = 0; conectar(); } });
  setInterval(render, 1000);

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // Quando sai versão nova do app, recarrega uma vez para já usar ela.
    const tinhaVersao = !!navigator.serviceWorker.controller;
    let recarregou = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (tinhaVersao && !recarregou) { recarregou = true; location.reload(); }
    });
    navigator.serviceWorker.register('sw.js').catch(() => { /* funciona sem offline */ });
  }

  aplicarPreferenciaAnimacao();
  cfg = carregarCfg();
  if (cfg) conectar(); else abrirConfig(false);
  render();
})();
