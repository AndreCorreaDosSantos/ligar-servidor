/*
 * MiniMQTT — cliente MQTT 3.1.1 mínimo sobre WebSocket (sem dependências).
 * Suporta: CONNECT com usuário/senha, SUBSCRIBE (QoS 0/1), PUBLISH (QoS 0/1),
 * PUBACK, PINGREQ/PINGRESP e DISCONNECT. Basta para falar com o ESP32.
 */
(function (raiz) {
  'use strict';

  const codificador = new TextEncoder();
  const decodificador = new TextDecoder();

  const ERROS_CONNACK = {
    1: 'Versão de protocolo recusada pelo broker',
    2: 'ID de cliente recusado',
    3: 'Broker indisponível',
    4: 'Usuário ou senha incorretos',
    5: 'Não autorizado',
  };

  function juntar(...partes) {
    const total = partes.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    for (const p of partes) { out.set(p, pos); pos += p.length; }
    return out;
  }
  const u16 = (n) => new Uint8Array([(n >> 8) & 0xff, n & 0xff]);
  const texto = (s) => { const b = codificador.encode(s); return juntar(u16(b.length), b); };
  function tamanhoRestante(n) {
    const out = [];
    do {
      let d = n % 128;
      n = Math.floor(n / 128);
      if (n > 0) d |= 0x80;
      out.push(d);
    } while (n > 0);
    return new Uint8Array(out);
  }
  function pacote(tipo, flags, ...partes) {
    const corpo = juntar(...partes);
    return juntar(new Uint8Array([(tipo << 4) | flags]), tamanhoRestante(corpo.length), corpo);
  }

  class MiniMQTT {
    constructor(opcoes) {
      this.url = opcoes.url;
      this.usuario = opcoes.usuario || '';
      this.senha = opcoes.senha || '';
      this.idCliente = opcoes.idCliente || 'app-' + Math.random().toString(36).slice(2, 10);
      this.keepalive = opcoes.keepalive || 30;
      this.WS = opcoes.WebSocket || raiz.WebSocket;
      this.tratadores = {};
      this.buffer = new Uint8Array(0);
      this.proximoId = 1;
      this.pendentes = new Map();
      this.conectado = false;
      this.ws = null;
    }

    on(evento, fn) { (this.tratadores[evento] = this.tratadores[evento] || []).push(fn); return this; }
    emitir(evento, ...args) {
      for (const fn of this.tratadores[evento] || []) {
        try { fn(...args); } catch (e) { console.error(e); }
      }
    }

    conectar() {
      return new Promise((resolver, rejeitar) => {
        let resolvido = false;
        const falhar = (erro) => { if (!resolvido) { resolvido = true; rejeitar(erro); } };
        let ws;
        try {
          ws = new this.WS(this.url, ['mqtt']);
        } catch (e) {
          falhar(new Error('Endereço do broker inválido'));
          return;
        }
        ws.binaryType = 'arraybuffer';
        this.ws = ws;
        this.buffer = new Uint8Array(0);

        const limite = setTimeout(() => {
          falhar(new Error('Tempo esgotado ao conectar no broker'));
          try { ws.close(); } catch (_) { /* nada */ }
        }, 15000);

        this._aoConnack = (codigo) => {
          clearTimeout(limite);
          if (codigo === 0) {
            resolvido = true;
            this.conectado = true;
            this._iniciarPing();
            resolver();
            this.emitir('conectado');
          } else {
            falhar(new Error(ERROS_CONNACK[codigo] || 'Conexão recusada (código ' + codigo + ')'));
            try { ws.close(); } catch (_) { /* nada */ }
          }
        };

        ws.onopen = () => ws.send(this._pacoteConnect());
        ws.onmessage = (ev) => {
          this.ultimoRecebido = Date.now();
          const dados = ev.data instanceof ArrayBuffer ? new Uint8Array(ev.data) : new Uint8Array(0);
          this._receber(dados);
        };
        ws.onerror = () => falhar(new Error('Não foi possível abrir a conexão com o broker'));
        ws.onclose = (ev) => {
          clearTimeout(limite);
          const estavaConectado = this.conectado;
          this._limpar();
          falhar(new Error('Conexão fechada pelo broker (' + ev.code + ')'));
          if (estavaConectado) this.emitir('desconectado', ev);
        };
      });
    }

    inscrever(topicos, qos = 1) {
      const id = this._novoId();
      const partes = [u16(id)];
      for (const t of topicos) partes.push(texto(t), new Uint8Array([qos]));
      return this._enviarEsperando(id, pacote(8, 0x02, ...partes));
    }

    publicar(topico, mensagem, { qos = 1, reter = false } = {}) {
      const corpo = codificador.encode(mensagem);
      if (qos === 0) {
        this._enviar(pacote(3, reter ? 1 : 0, texto(topico), corpo));
        return Promise.resolve();
      }
      const id = this._novoId();
      return this._enviarEsperando(id, pacote(3, (1 << 1) | (reter ? 1 : 0), texto(topico), u16(id), corpo));
    }

    desconectar() {
      if (!this.ws) return;
      try { this._enviar(new Uint8Array([0xe0, 0x00])); } catch (_) { /* nada */ }
      try { this.ws.close(); } catch (_) { /* nada */ }
    }

    // ---------------------------------------------------------- internos ---
    _pacoteConnect() {
      let flags = 0x02;                       // clean session
      const carga = [texto(this.idCliente)];
      if (this.usuario) { flags |= 0x80; carga.push(texto(this.usuario)); }
      if (this.senha) { flags |= 0x40; carga.push(texto(this.senha)); }
      return pacote(1, 0, texto('MQTT'), new Uint8Array([4, flags]), u16(this.keepalive), ...carga);
    }

    _novoId() {
      const id = this.proximoId;
      this.proximoId = this.proximoId >= 65535 ? 1 : this.proximoId + 1;
      return id;
    }

    _enviar(bytes) {
      if (!this.ws || this.ws.readyState !== 1) throw new Error('Sem conexão com o broker');
      this.ws.send(bytes);
    }

    _enviarEsperando(id, bytes) {
      return new Promise((resolver, rejeitar) => {
        const limite = setTimeout(() => {
          this.pendentes.delete(id);
          rejeitar(new Error('O broker não confirmou o envio'));
        }, 10000);
        this.pendentes.set(id, { resolver, rejeitar, limite });
        try { this._enviar(bytes); } catch (e) {
          clearTimeout(limite);
          this.pendentes.delete(id);
          rejeitar(e);
        }
      });
    }

    _confirmar(id, valor) {
      const p = this.pendentes.get(id);
      if (!p) return;
      clearTimeout(p.limite);
      this.pendentes.delete(id);
      p.resolver(valor);
    }

    _receber(pedaco) {
      this.buffer = juntar(this.buffer, pedaco);
      for (;;) {
        if (this.buffer.length < 2) return;
        let mult = 1, valor = 0, i = 1, byte;
        do {
          if (i >= this.buffer.length) return;          // falta chegar o resto
          byte = this.buffer[i++];
          valor += (byte & 0x7f) * mult;
          mult *= 128;
          if (i > 5) { this.ws.close(); return; }       // pacote malformado
        } while (byte & 0x80);
        const fim = i + valor;
        if (this.buffer.length < fim) return;
        const cabecalho = this.buffer[0];
        const corpo = this.buffer.slice(i, fim);
        this.buffer = this.buffer.slice(fim);
        this._tratar(cabecalho, corpo);
      }
    }

    _tratar(cabecalho, corpo) {
      const tipo = cabecalho >> 4;
      switch (tipo) {
        case 2:                                          // CONNACK
          if (this._aoConnack) this._aoConnack(corpo[1]);
          break;
        case 3: {                                        // PUBLISH
          const qos = (cabecalho >> 1) & 0x03;
          const retido = (cabecalho & 0x01) === 1;
          const tam = (corpo[0] << 8) | corpo[1];
          const topico = decodificador.decode(corpo.slice(2, 2 + tam));
          let pos = 2 + tam;
          if (qos > 0) {
            const id = (corpo[pos] << 8) | corpo[pos + 1];
            pos += 2;
            if (qos === 1) this._enviar(pacote(4, 0, u16(id)));
          }
          const mensagem = decodificador.decode(corpo.slice(pos));
          this.emitir('mensagem', topico, mensagem, { retido, qos });
          break;
        }
        case 4:                                          // PUBACK
          this._confirmar((corpo[0] << 8) | corpo[1]);
          break;
        case 9: {                                        // SUBACK
          const id = (corpo[0] << 8) | corpo[1];
          const codigos = Array.from(corpo.slice(2));
          const p = this.pendentes.get(id);
          if (p && codigos.some((c) => c === 0x80)) {
            clearTimeout(p.limite);
            this.pendentes.delete(id);
            p.rejeitar(new Error('O broker recusou a inscrição (confira as permissões da credencial)'));
          } else {
            this._confirmar(id, codigos);
          }
          break;
        }
        case 13:                                         // PINGRESP
          break;
        default:
          break;
      }
    }

    _iniciarPing() {
      this.ultimoRecebido = Date.now();
      clearInterval(this._ping);
      this._ping = setInterval(() => {
        if (Date.now() - this.ultimoRecebido > this.keepalive * 1500) {
          try { this.ws.close(); } catch (_) { /* nada */ }
          return;
        }
        try { this._enviar(new Uint8Array([0xc0, 0x00])); } catch (_) { /* nada */ }
      }, (this.keepalive * 1000) / 2);
    }

    _limpar() {
      clearInterval(this._ping);
      this.conectado = false;
      for (const [, p] of this.pendentes) {
        clearTimeout(p.limite);
        p.rejeitar(new Error('Conexão perdida'));
      }
      this.pendentes.clear();
    }
  }

  raiz.MiniMQTT = MiniMQTT;
  if (typeof module !== 'undefined' && module.exports) module.exports = MiniMQTT;
})(typeof self !== 'undefined' ? self : globalThis);
