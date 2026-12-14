// ==UserScript==
// @name         Tatu Assistente Web - Bot
// @namespace    http://tampermonkey.net/
// @version      1.8
// @description  Assistente com bot opcional, interruptor geral e botão minimizar/restaurar. Rede neural, aprendizado e painel de evolução.
// @author       Você
// @match        https://tatu.triadevsolutions.com.br/*
// @grant        none
// @updateURL    https://raw.githubusercontent.com/J0rdaann/-tatu-assistente/master/assistente-jogos-web/assets/tatu-assistente-com-bot.js
// @downloadURL  https://raw.githubusercontent.com/J0rdaann/-tatu-assistente/master/assistente-jogos-web/assets/tatu-assistente-com-bot.js
// ==/UserScript==

(() => {
  'use strict';
  if (window.TatuAssist?.parar) window.TatuAssist.parar();

  const DIR_X = [0, 1, 0, -1];
  const DIR_Y = [-1, 0, 1, 0];
  const EDGES = [[0, 3], [0, 0], [1, 0], [1, 1], [1, 2], [0, 2]];
  const posKey = (x, y) => `${x},${y}`;
  const countBits = value => {
    let count = 0;
    for (let i = 0; i < 6; i++) count += (value >> i) & 1;
    return count;
  };
  const transformMask = value => ((value >> 3) | (value << 3)) & 63;
  const shapes = Array.from({ length: 63 }, (_, i) => i + 1)
    .filter(value => value <= transformMask(value))
    .sort((a, b) => countBits(a) - countBits(b) || a - b);
  const variants = count => shapes.filter(mask => countBits(mask) === count);
  const masks = [
    ...Array.from({ length: 30 }, (_, i) => variants(1)[i % 3]),
    ...[2, 3, 4, 5, 6].flatMap(count =>
      variants(count).flatMap(mask =>
        Array([0, 0, 3, 2, 1, 1, 1][count]).fill(mask)
      )
    )
  ];

  function cells(placement) {
    const { x, y, giro } = placement;
    return [
      { x, y },
      { x: x + DIR_X[(1 + giro) % 4], y: y + DIR_Y[(1 + giro) % 4] }
    ];
  }

  function edges(mask, placement) {
    const squares = cells(placement);
    return EDGES.map(([cell, side], bit) => {
      const dir = (side + placement.giro) % 4;
      const { x, y } = squares[cell];
      return {
        x, y, dir,
        px: x + DIR_X[dir], py: y + DIR_Y[dir],
        tunnel: Boolean((mask >> bit) & 1)
      };
    });
  }

  function boardState(tiles) {
    const occupied = new Map();
    const open = new Map();
    for (const tile of tiles) {
      for (const c of cells(tile)) {
        occupied.set(posKey(c.x, c.y), [false, false, false, false]);
      }
      for (const edge of edges(tile.mask, tile)) {
        if (edge.tunnel) occupied.get(posKey(edge.x, edge.y))[edge.dir] = true;
      }
    }
    for (const tile of tiles) {
      for (const edge of edges(tile.mask, tile)) {
        if (!edge.tunnel || occupied.has(posKey(edge.px, edge.py))) continue;
        const key = posKey(edge.px, edge.py);
        const entry = open.get(key) ?? { x: edge.px, y: edge.py, dirs: [] };
        entry.dirs.push((edge.dir + 2) % 4);
        open.set(key, entry);
      }
    }
    return { occupied, open };
  }

  const totalOpen = state => [...state.open.values()]
    .reduce((sum, entry) => sum + entry.dirs.length, 0);
  const holes = state => [...state.open.values()].filter(entry =>
    [0, 1, 2, 3].every(dir =>
      state.occupied.has(posKey(entry.x + DIR_X[dir], entry.y + DIR_Y[dir]))
    )
  );

  function fits(state, mask, placement) {
    if (cells(placement).some(c => state.occupied.has(posKey(c.x, c.y)))) return false;
    let connected = false;
    for (const edge of edges(mask, placement)) {
      const adjacent = state.occupied.get(posKey(edge.px, edge.py));
      if (!adjacent) continue;
      if (adjacent[(edge.dir + 2) % 4] !== edge.tunnel) return false;
      if (edge.tunnel) connected = true;
    }
    return connected;
  }

  function placements(state, mask) {
    const seen = new Set();
    const output = [];
    for (const entry of state.open.values()) {
      for (let giro = 0; giro < 4; giro++) {
        for (const offset of [0, 1]) {
          const side = (1 + giro) % 4;
          const candidate = {
            x: entry.x - offset * DIR_X[side],
            y: entry.y - offset * DIR_Y[side],
            giro
          };
          const key = edges(mask, candidate)
            .filter(edge => edge.tunnel)
            .map(edge => `${edge.x},${edge.y},${edge.dir}`)
            .sort().join(';') + '|' + cells(candidate)
            .map(c => posKey(c.x, c.y)).sort().join(';');
          if (seen.has(key)) continue;
          seen.add(key);
          if (fits(state, mask, candidate)) output.push(candidate);
        }
      }
    }
    return output;
  }

  function findGame() {
    const mount = document.getElementById('raiz');
    const key = mount && Object.keys(mount)
      .find(key => key.startsWith('__reactContainer$'));
    let current = key ? mount[key] : null;
    current = current?.stateNode?.current ?? current;
    if (!current) return null;
    const stack = [current];
    while (stack.length) {
      const node = stack.pop();
      const game = node.memoizedProps?.e?.sala;
      if (game && Array.isArray(game.mesa) && Array.isArray(game.mao)) return game;
      if (node.sibling) stack.push(node.sibling);
      if (node.child) stack.push(node.child);
    }
    return null;
  }

  function evaluate(game) {
    const current = boardState(game.mesa);
    const before = totalOpen(current);
    const optionsByCard = game.mao.map(card =>
      Number.isInteger(card) && masks[card] !== undefined
        ? placements(current, masks[card]) : []
    );
    const ranked = [];
    game.mao.forEach((card, index) => {
      if (!Number.isInteger(card) || masks[card] === undefined) return;
      for (const option of optionsByCard[index]) {
        const state = boardState([...game.mesa, { mask: masks[card], ...option }]);
        const after = totalOpen(state);
        const risk = holes(state).length;
        ranked.push({ card, cardPosition: index + 1, ...option, before, after, risk });
      }
    });
    ranked.sort((a, b) => {
      // Objetivo: fechar todos os túneis tem prioridade máxima
      if (bot.objetivos.fecharTodos) {
        const aFecha = a.after === 0 ? 0 : 1;
        const bFecha = b.after === 0 ? 0 : 1;
        if (aFecha !== bFecha) return aFecha - bFecha;
      }
      // Risco: jogadas sem risco de fuga primeiro
      const riscoA = a.risk > 0 ? 1 : 0;
      const riscoB = b.risk > 0 ? 1 : 0;
      if (riscoA !== riscoB) return riscoA - riscoB;
      // Menos túneis abertos depois da jogada
      if (a.after !== b.after) return a.after - b.after;
      // Menor risco absoluto (número de buracos)
      if (a.risk !== b.risk) return a.risk - b.risk;
      // Objetivo: usar carta mais à esquerda da mão primeiro
      if (bot.objetivos.cartaEsquerda) {
        if (a.cardPosition !== b.cardPosition) return a.cardPosition - b.cardPosition;
      }
      // Aprendizado leve: desempate por histórico positivo (não sobrescreve a estratégia)
      a._aprendizado = aprendizado.pontuacao(a);
      b._aprendizado = aprendizado.pontuacao(b);
      const pa = a._aprendizado ?? 0;
      const pb = b._aprendizado ?? 0;
      if (pa !== pb) return pb - pa;
      // Desempate determinístico final pela posição na mão
      return a.cardPosition - b.cardPosition;
    });
    const best = ranked[0];
    if (best) {
      const target = cells(best).find(c => current.open.has(posKey(c.x, c.y)));
      if (target) {
        best.target = target;
        const rotations = optionsByCard[best.cardPosition - 1]
          .filter(option => cells(option).some(c =>
            posKey(c.x, c.y) === posKey(target.x, target.y)
          ));
        best.rotationIndex = rotations.findIndex(option =>
          option.x === best.x && option.y === best.y && option.giro === best.giro
        ) + 1;
        best.rotationCount = rotations.length;
      }
    }
    return { ranked, best, before, yourTurn: game.vez === game.eu && game.fase === 'jogo', canSwap: game.possoTrocar };
  }

  const SVGNS = 'http://www.w3.org/2000/svg';
  let panel = null;
  let timer = null;
  let lastSignature = null;
  let assistenteAtivo = true; // interruptor geral do assistente
  let painelMinimizado = false; // controle de minimizar/restaurar painel
  const bot = {
    enabled: false, paused: true, busy: false, mode: 'simular', allowRisk: false,
    objetivos: { fecharTodos: false, semRisco: false, cartaEsquerda: false },
    generation: 0, lastSubmitted: null, lastSimulated: null,
    status: 'Desligado', logs: [], steps: 0
  };

  // ---------------- Aprendizado simples (histórico de jogadas) ----------------
  const APRENDIZAGEM_KEY = 'tatu_assistente_aprendizado';
  const APRENDIZAGEM_MAX = 3000; // limite de jogadas salvas (leve: poucos MB no localStorage)

  const aprendizado = {
    historico: [],          // { chave, carta, x, y, giro, resultado, data }
    estatisticas: new Map(),// chave -> { v: vitorias, d: derrotas, e: empates, t: total }
    partida: [],            // jogadas da partida atual (aguardando resultado)
    partidaAtiva: false,

    chaveSituacao(game, opcao) {
      // Chave leve que agrupa situações semelhantes (não o tabuleiro inteiro)
      const antes = boardState(game.mesa);
      const antesAbertos = totalOpen(antes);
      const maoOrd = [...game.mao].sort((a, b) => a - b).join(',');
      return `${antesAbertos}|${maoOrd}|${opcao.mask}|${opcao.after}|${opcao.risk > 0 ? 1 : 0}`;
    },

    carregar() {
      try {
        const bruto = localStorage.getItem(APRENDIZAGEM_KEY);
        if (bruto) {
          const obj = JSON.parse(bruto);
          this.historico = Array.isArray(obj.historico) ? obj.historico : [];
          if (this.historico.length > APRENDIZAGEM_MAX) {
            this.historico = this.historico.slice(-APRENDIZAGEM_MAX);
          }
          this.reconstruirEstatisticas();
          logBot('APRENDIZADO', `Carregado: ${this.historico.length} jogadas`);
        }
      } catch (error) {
        console.warn('[TatuAssist] Falha ao carregar aprendizado:', error);
      }
    },

    salvar() {
      try {
        localStorage.setItem(APRENDIZAGEM_KEY, JSON.stringify({ historico: this.historico }));
      } catch (error) {
        console.warn('[TatuAssist] Falha ao salvar aprendizado:', error);
      }
    },

    reconstruirEstatisticas() {
      this.estatisticas.clear();
      for (const h of this.historico) {
        let est = this.estatisticas.get(h.chave);
        if (!est) { est = { v: 0, d: 0, e: 0, t: 0 }; this.estatisticas.set(h.chave, est); }
        est.t++;
        if (h.resultado === 'V') est.v++;
        else if (h.resultado === 'D') est.d++;
        else if (h.resultado === 'E') est.e++;
      }
    },

    iniciarPartida() {
      this.partida = [];
      this.partidaAtiva = true;
    },

    registrarJogada(opcao) {
      if (!this.partidaAtiva || !opcao) return;
      const jogo = findGame();
      this.partida.push({
        chave: this.chaveSituacao(jogo, opcao),
        carta: opcao.cardPosition,
        x: opcao.x, y: opcao.y, giro: opcao.giro,
        resultado: null,
        data: Date.now()
      });
    },

    finalizarPartida(resultado) {
      // resultado: 'V' | 'D' | 'E'
      if (!this.partidaAtiva) return;
      this.partidaAtiva = false;
      for (const jogada of this.partida) {
        jogada.resultado = resultado;
        this.historico.push(jogada);
      }
      if (this.historico.length > APRENDIZAGEM_MAX) {
        this.historico = this.historico.slice(-APRENDIZAGEM_MAX);
      }
      this.reconstruirEstatisticas();
      this.salvar();
      logBot('APRENDIZADO', `Partida finalizada: ${resultado} (${this.partida.length} jogadas)`);
      this.partida = [];

      // Registrar evolução da rede após cada partida
      const totalV = this.historico.filter(h => h.resultado === 'V').length;
      const totalD = this.historico.filter(h => h.resultado === 'D').length;
      const totalE = this.historico.filter(h => h.resultado === 'E').length;
      const totalPartidas = totalV + totalD + totalE;
      const taxaAcerto = totalPartidas > 0 ? totalV / totalPartidas : 0;
      if (taxaAcerto > redeMelhorTaxaAcerto) redeMelhorTaxaAcerto = taxaAcerto;

      if (resultado === 'V') {
        redeSequenciaAtual = redeSequenciaAtual >= 0 ? redeSequenciaAtual + 1 : 1;
        redeSequenciaVitorias = Math.max(redeSequenciaVitorias, redeSequenciaAtual);
      } else if (resultado === 'D') {
        redeSequenciaAtual = redeSequenciaAtual <= 0 ? redeSequenciaAtual - 1 : -1;
      }

      redeEvolucao.push({
        data: Date.now(),
        jogadas: this.partida.length,
        vitorias: totalV,
        derrotas: totalD,
        empates: totalE,
        taxaAcerto: taxaAcerto,
        confiancaMedia: redeConfiancaMedia,
        perdaMedia: redeUltimaPerdaMedia
      });
      salvarEvolucao();

      // Retreina a rede neural com o novo resultado (apenas se resultado definido)
      if (resultado === 'V' || resultado === 'D') {
        treinarRedeComHistorico();
      }
    },

    pontuacao(opcao) {
      // Retorna score de 0 a 1: quanto maior, melhor a jogada segundo a rede neural.
      // Usa a rede neural como entrada principal; histórico simples como desempate.
      const jogo = findGame();
      if (!jogo) return 0;
      const entrada = vetorEntradaJogada(jogo, opcao);
      const previsao = redeNeural.prever(entrada);
      const scoreRede = previsao.saida[0][0]; // 0 a 1

      // Histórico simples como reforço (quando há confiança suficiente)
      const chave = this.chaveSituacao(jogo, opcao);
      const est = this.estatisticas.get(chave);
      let scoreHistorico = 0.5; // neutro
      if (est && est.t >= 3) {
        scoreHistorico = est.v / est.t; // taxa de vitória histórica
      }

      // Combina: rede neural tem peso 0.7, histórico 0.3
      return scoreRede * 0.7 + scoreHistorico * 0.3;
    },

    resumo() {
      const total = this.historico.length;
      const vitorias = this.historico.filter(h => h.resultado === 'V').length;
      const derrotas = this.historico.filter(h => h.resultado === 'D').length;
      return { total, vitorias, derrotas, empates: total - vitorias - derrotas };
    }
  };

  aprendizado.carregar();

  // ==================== Rede Neural Simples (MLP em JS puro) ====================
  // Sem dependências externas. Funciona no Tampermonkey/Edge v5.5.1.
  const REDE_NEURAL_KEY = 'tatu_rede_neural_pesos';
  const REDE_ENTRADAS = 8;
  const REDE_ESCONDIDAS = 6;
  const REDE_SAIDAS = 1;

  class RedeNeural {
    constructor(entradas, escondidas, saidas, taxaAprendizagem = 0.15) {
      this.entradas = entradas;
      this.escondidas = escondidas;
      this.saidas = saidas;
      this.taxa = taxaAprendizagem;
      this.pesosEH = this.matrizAleatoria(escondidas, entradas);
      this.pesosHS = this.matrizAleatoria(saidas, escondidas);
      this.biasE = this.matrizAleatoria(escondidas, 1);
      this.biasS = this.matrizAleatoria(saidas, 1);
    }

    matrizAleatoria(linhas, colunas) {
      const m = [];
      for (let i = 0; i < linhas; i++) {
        m[i] = [];
        for (let j = 0; j < colunas; j++) {
          m[i][j] = Math.random() * 2 - 1;
        }
      }
      return m;
    }

    sigmoid(x) { return 1 / (1 + Math.exp(-x)); }
    dsigmoid(y) { return y * (1 - y); }

    coluna(arr) { return arr.map(v => [v]); }

    prever(vetorEntrada) {
      const entrada = this.coluna(vetorEntrada);
      let escondida = this.multiplicarMatrizes(this.pesosEH, entrada);
      escondida = this.somarMatriz(escondida, this.biasE);
      escondida = escondida.map(linha => [this.sigmoid(linha[0])]);
      let saida = this.multiplicarMatrizes(this.pesosHS, escondida);
      saida = this.somarMatriz(saida, this.biasS);
      saida = saida.map(linha => [this.sigmoid(linha[0])]);
      return { entrada, escondida, saida };
    }

    multiplicarMatrizes(A, B) {
      const result = [];
      for (let i = 0; i < A.length; i++) {
        result[i] = [];
        for (let j = 0; j < B[0].length; j++) {
          let soma = 0;
          for (let k = 0; k < A[0].length; k++) {
            soma += A[i][k] * B[k][j];
          }
          result[i][j] = soma;
        }
      }
      return result;
    }

    somarMatriz(A, B) {
      return A.map((linha, i) => linha.map((val, j) => val + B[i][j]));
    }

    subtrairMatrizes(A, B) {
      return A.map((linha, i) => linha.map((val, j) => val - B[i][j]));
    }

    transpor(m) {
      return m[0].map((_, iCol) => m.map(linha => linha[iCol]));
    }

    treinar(vetorEntrada, alvo) {
      const alvoMatriz = this.coluna([alvo]);
      const passo = this.prever(vetorEntrada);
      const erroSaida = alvoMatriz.map((linha, i) => [linha[0] - passo.saida[i][0]]);
      const gradienteSaida = passo.saida.map(linha => [this.dsigmoid(linha[0])]);
      for (let i = 0; i < gradienteSaida.length; i++) {
        gradienteSaida[i][0] *= erroSaida[i][0] * this.taxa;
      }
      const deltaPesosHS = this.multiplicarMatrizes(gradienteSaida, this.transpor(passo.escondida));
      this.pesosHS = this.subtrairMatrizes(this.pesosHS, deltaPesosHS);
      this.biasS = this.subtrairMatrizes(this.biasS, gradienteSaida);
      const erroEscondida = this.multiplicarMatrizes(this.transpor(this.pesosHS), erroSaida);
      const gradienteEscondida = passo.escondida.map(linha => [this.dsigmoid(linha[0])]);
      for (let i = 0; i < gradienteEscondida.length; i++) {
        gradienteEscondida[i][0] *= erroEscondida[i][0] * this.taxa;
      }
      const deltaPesosEH = this.multiplicarMatrizes(gradienteEscondida, this.transpor(passo.entrada));
      this.pesosEH = this.subtrairMatrizes(this.pesosEH, deltaPesosEH);
      this.biasE = this.subtrairMatrizes(this.biasE, gradienteEscondida);
    }

    salvar(chave) {
      try {
        localStorage.setItem(chave, JSON.stringify({
          pesosEH: this.pesosEH,
          pesosHS: this.pesosHS,
          biasE: this.biasE,
          biasS: this.biasS
        }));
      } catch (e) { console.warn('[RedeNeural] Falha ao salvar:', e); }
    }

    carregar(chave) {
      try {
        const bruto = localStorage.getItem(chave);
        if (!bruto) return false;
        const obj = JSON.parse(bruto);
        this.pesosEH = obj.pesosEH;
        this.pesosHS = obj.pesosHS;
        this.biasE = obj.biasE;
        this.biasS = obj.biasS;
        return true;
      } catch (e) { console.warn('[RedeNeural] Falha ao carregar:', e); return false; }
    }
  }

  const redeNeural = new RedeNeural(REDE_ENTRADAS, REDE_ESCONDIDAS, REDE_SAIDAS, 0.15);
  let redeTreinada = false;
  let redeEpocas = 0;
  let redeJogadasTreino = 0;
  let redeUltimoTreino = null;
  let redeConfiancaMedia = 0;
  const redeHistoricoPrevisoes = []; // últimas 20 previsões para calcular confiança

  // ==================== Rastreamento de Evolução da Rede Neural ====================
  const REDE_EVOLUCAO_KEY = 'tatu_rede_evolucao';
  const redeEvolucao = []; // { data, jogadas, vitorias, derrotas, empates, taxaAcerto, confiancaMedia, perdaMedia }
  let redeMelhorTaxaAcerto = 0;
  let redeSequenciaVitorias = 0;
  let redeSequenciaAtual = 0; // positivo = vitorias seguidas, negativo = derrotas seguidas
  let redeUltimaPerdaMedia = 0;

  function carregarEvolucao() {
    try {
      const bruto = localStorage.getItem(REDE_EVOLUCAO_KEY);
      if (bruto) {
        const obj = JSON.parse(bruto);
        if (Array.isArray(obj.evolucao)) redeEvolucao.push(...obj.evolucao);
        redeMelhorTaxaAcerto = obj.melhorTaxaAcerto || 0;
        redeSequenciaVitorias = obj.sequenciaVitorias || 0;
        logBot('EVOLUCAO', `Carregado: ${redeEvolucao.length} registros de partida`);
      }
    } catch (e) {
      console.warn('[Evolucao] Falha ao carregar:', e);
    }
  }

  function salvarEvolucao() {
    try {
      const ultimas = redeEvolucao.slice(-100); // manter últimas 100 partidas
      localStorage.setItem(REDE_EVOLUCAO_KEY, JSON.stringify({
        evolucao: ultimas,
        melhorTaxaAcerto: redeMelhorTaxaAcerto,
        sequenciaVitorias: redeSequenciaVitorias
      }));
    } catch (e) {
      console.warn('[Evolucao] Falha ao salvar:', e);
    }
  }

  // ==================== Exportar / Limpar dados ====================
  function exportarDados() {
    const dados = {
      exportadoEm: new Date().toISOString(),
      versao: '1.7',
      aprendizado: {
        historico: aprendizado.historico,
        estatisticas: Array.from(aprendizado.estatisticas.entries()).map(([k, v]) => ({ chave: k, ...v })),
        totalJogadas: aprendizado.historico.length
      },
      redeNeural: {
        treinada: redeTreinada,
        epocas: redeEpocas,
        jogadasTreino: redeJogadasTreino,
        ultimoTreino: redeUltimoTreino,
        pesosEH: redeNeural.pesosEH,
        pesosHS: redeNeural.pesosHS,
        biasE: redeNeural.biasE,
        biasS: redeNeural.biasS
      },
      evolucao: {
        registros: redeEvolucao,
        melhorTaxaAcerto: redeMelhorTaxaAcerto,
        sequenciaVitorias: redeSequenciaVitorias,
        sequenciaAtual: redeSequenciaAtual,
        ultimaPerdaMedia: redeUltimaPerdaMedia
      }
    };

    const blob = new Blob([JSON.stringify(dados, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tatu_assistente_backup_${new Date().toISOString().slice(0, 16).replace(/[:]/g, '-')}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    logBot('EXPORTACAO', 'Dados exportados para JSON');
    sayBot('Dados exportados com sucesso', 0);
  }

  function limparMemoria() {
    try {
      localStorage.removeItem(APRENDIZAGEM_KEY);
      localStorage.removeItem(REDE_NEURAL_KEY);
      localStorage.removeItem(REDE_EVOLUCAO_KEY);
      aprendizado.historico = [];
      aprendizado.estatisticas.clear();
      aprendizado.partida = [];
      aprendizado.partidaAtiva = false;
      redeEvolucao.length = 0;
      redeMelhorTaxaAcerto = 0;
      redeSequenciaVitorias = 0;
      redeSequenciaAtual = 0;
      redeUltimaPerdaMedia = 0;
      redeTreinada = false;
      redeEpocas = 0;
      redeJogadasTreino = 0;
      redeUltimoTreino = null;
      redeConfiancaMedia = 0;
      logBot('MEMORIA_LIMPA', 'Todos os dados foram apagados');
      sayBot('Memória limpa', 0);
      updateControls();
    } catch (e) {
      console.warn('[Memoria] Falha ao limpar:', e);
    }
  }

  function importarDados(dados) {
    try {
      if (!dados) throw Error('Dados vazios');

      // Aprendizado
      if (dados.aprendizado) {
        if (Array.isArray(dados.aprendizado.historico)) {
          aprendizado.historico = dados.aprendizado.historico;
          if (aprendizado.historico.length > APRENDIZAGEM_MAX) {
            aprendizado.historico = aprendizado.historico.slice(-APRENDIZAGEM_MAX);
          }
        }
        aprendizado.reconstruirEstatisticas();
        aprendizado.salvar();
      }

      // Rede neural
      if (dados.redeNeural) {
        redeTreinada = Boolean(dados.redeNeural.treinada);
        redeEpocas = dados.redeNeural.epocas || 0;
        redeJogadasTreino = dados.redeNeural.jogadasTreino || 0;
        redeUltimoTreino = dados.redeNeural.ultimoTreino || null;

        if (dados.redeNeural.pesosEH) redeNeural.pesosEH = dados.redeNeural.pesosEH;
        if (dados.redeNeural.pesosHS) redeNeural.pesosHS = dados.redeNeural.pesosHS;
        if (dados.redeNeural.biasE) redeNeural.biasE = dados.redeNeural.biasE;
        if (dados.redeNeural.biasS) redeNeural.biasS = dados.redeNeural.biasS;

        redeNeural.salvar(REDE_NEURAL_KEY);
        atualizarMetricasRede();
      }

      // Evolução
      if (dados.evolucao) {
        if (Array.isArray(dados.evolucao.registros)) {
          redeEvolucao.push(...dados.evolucao.registros);
          if (redeEvolucao.length > 100) redeEvolucao = redeEvolucao.slice(-100);
        }
        redeMelhorTaxaAcerto = dados.evolucao.melhorTaxaAcerto ?? 0;
        redeSequenciaVitorias = dados.evolucao.sequenciaVitorias ?? 0;
        redeSequenciaAtual = dados.evolucao.sequenciaAtual ?? 0;
        redeUltimaPerdaMedia = dados.evolucao.ultimaPerdaMedia ?? 0;
        salvarEvolucao();
      }

      logBot('IMPORTACAO', 'Dados importados com sucesso');
      sayBot('Dados importados', 0);
      updateControls();
    } catch (e) {
      console.warn('[Importar] Falha:', e);
      alert('Erro ao importar dados: ' + e.message);
    }
  }

  function calcularPerdaMedia(historico) {
    if (!redeTreinada || historico.length === 0) return 0;
    let somaErro = 0;
    for (const h of historico) {
      const entrada = vetorEntradaAproximada(h);
      const alvo = resultadoParaAlvo(h.resultado);
      const previsao = redeNeural.prever(entrada);
      const predito = previsao.saida[0][0];
      somaErro += Math.pow(alvo - predito, 2);
    }
    return somaErro / historico.length;
  }

  function avaliarRedeNoHistorico() {
    if (!redeTreinada || aprendizado.historico.length === 0) return 0;
    let acertos = 0;
    for (const h of aprendizado.historico) {
      const entrada = vetorEntradaAproximada(h);
      const alvo = resultadoParaAlvo(h.resultado);
      const predito = redeNeural.prever(entrada).saida[0][0];
      const acertou = (alvo >= 0.5 && predito >= 0.5) || (alvo < 0.5 && predito < 0.5);
      if (acertou) acertos++;
    }
    return acertos / aprendizado.historico.length;
  }

  // Extrai as 8 features de entrada para uma jogada candidata
  function vetorEntradaJogada(game, opcao) {
    if (!game || !opcao) return new Array(REDE_ENTRADAS).fill(0.5);
    const antes = boardState(game.mesa);
    const antesAbertos = totalOpen(antes);
    const depoisAbertos = opcao.after;
    const risco = opcao.risk > 0 ? 1 : 0;
    const fechaTodos = depoisAbertos === 0 ? 1 : 0;
    const posicaoCarta = opcao.cardPosition / 5; // normaliza 1..5 -> 0.2..1
    const giro = opcao.giro / 3; // normaliza 0..3 -> 0..1
    const objetivoFecharTodos = bot.objetivos.fecharTodos ? 1 : 0;
    const objetivoSemRisco = bot.objetivos.semRisco ? 1 : 0;
    const objetivoCartaEsquerda = bot.objetivos.cartaEsquerda ? 1 : 0;
    return [
      antesAbertos / 10,       // 0-1 aproximado
      depoisAbertos / 10,
      risco,
      fechaTodos,
      posicaoCarta,
      giro,
      objetivoFecharTodos,
      objetivoSemRisco
    ];
  }

  // Converte o resultado textual em alvo numérico (0 a 1)
  function resultadoParaAlvo(resultado) {
    if (resultado === 'V') return 1;
    if (resultado === 'D') return 0;
    return 0.5; // empate / inconclusivo
  }

  // Treina a rede com o histórico já salvo (executar uma vez ao carregar)
  function treinarRedeComHistorico() {
    const historico = aprendizado.historico;
    if (historico.length < 5) return false; // dados insuficientes

    let epocas = 30;
    if (historico.length < 20) epocas = 60;
    if (historico.length < 50) epocas = 100;

    for (let e = 0; e < epocas; e++) {
      for (const h of historico) {
        // Reconstruir o jogo é complexo; usamos as features salvas na chave quando possível.
        // Para treino inicial, usamos uma aproximação baseada nos dados que temos.
        const entrada = vetorEntradaAproximada(h);
        const alvo = resultadoParaAlvo(h.resultado);
        redeNeural.treinar(entrada, alvo);
      }
    }
    redeTreinada = true;
    redeEpocas = epocas;
    redeJogadasTreino = historico.length;
    redeUltimoTreino = Date.now();
    redeUltimaPerdaMedia = calcularPerdaMedia(historico);
    const taxaAcertoHistorico = avaliarRedeNoHistorico();
    redeNeural.salvar(REDE_NEURAL_KEY);
    salvarEvolucao();
    atualizarMetricasRede();
    logBot('REDE_NEURAL', `Treinada com ${historico.length} jogadas, ${epocas} épocas, perda: ${redeUltimaPerdaMedia.toFixed(4)}, acerto historico: ${(taxaAcertoHistorico * 100).toFixed(1)}%`);
    return true;
  }

  // Vetor de entrada aproximado a partir de um registro histórico salvo
  function vetorEntradaAproximada(h) {
    // h tem: chave, carta, x, y, giro, resultado
    // Reconstruímos features aproximadas a partir dos dados salvos
    const partes = h.chave.split('|');
    const antesAbertos = parseInt(partes[0]) || 0;
    const depoisAbertos = parseInt(partes[3]) || 0;
    const risco = parseInt(partes[4]) || 0;
    const fechaTodos = depoisAbertos === 0 ? 1 : 0;
    const posicaoCarta = (h.carta || 1) / 5;
    const giro = (h.giro !== undefined ? h.giro : 0) / 3;
    return [
      antesAbertos / 10,
      depoisAbertos / 10,
      risco,
      fechaTodos,
      posicaoCarta,
      giro,
      0, // objetivoFecharTodos (desconhecido no histórico antigo)
      0  // objetivoSemRisco (desconhecido no histórico antigo)
    ];
  }

  // Calcula confiança média e métricas de evolução da rede neural
  function atualizarMetricasRede() {
    if (!redeTreinada) {
      redeConfiancaMedia = 0;
      redeUltimaPerdaMedia = 0;
      return;
    }
    redeConfiancaMedia = redeJogadasTreino > 0 ? Math.min(0.5 + (redeJogadasTreino / 100), 0.95) : 0;
  }

  // Carrega pesos salvos e treina se houver histórico
  function inicializarRedeNeural() {
    const carregou = redeNeural.carregar(REDE_NEURAL_KEY);
    if (!carregou && aprendizado.historico.length >= 5) {
      treinarRedeComHistorico();
    } else if (carregou) {
      redeTreinada = true;
      logBot('REDE_NEURAL', 'Pesos carregados do localStorage');
    }
    atualizarMetricasRede();
  }

  try {
    inicializarRedeNeural();
    carregarEvolucao();
  } catch (error) {
    console.warn('[TatuAssist] Falha ao inicializar rede neural:', error);
  }

  const nap = ms => new Promise(resolve => setTimeout(resolve, ms));
  const isCurrentTurn = game => !!game && game.fase === 'jogo' && game.vez === game.eu;
  const gameSignature = game => game ? JSON.stringify([
    game.mesa, game.mao, game.vez, game.eu, game.fase, game.possoTrocar
  ]) : null;
  const logBot = (step, detail = '') => {
    const record = { hora: new Date().toLocaleTimeString(), passo: step, detalhe: detail };
    bot.logs.push(record);
    if (bot.logs.length > 60) bot.logs.shift();
    console.info('[TatuAssist BOT]', step, detail);
  };
  const sayBot = (status, step = bot.steps) => {
    bot.status = status; bot.steps = step;
    updateControls();
  };

  function cleanVisuals() {
    document.querySelectorAll('[data-tatu-dica="marcador"]').forEach(el => el.remove());
    document.querySelectorAll('.mao button.carta').forEach(button => {
      button.style.removeProperty('outline');
      button.style.removeProperty('outline-offset');
    });
  }

  function messageView() {
    ensurePanel();
    return panel.querySelector('[data-tatu-ui="message"]');
  }

  function ensurePanel() {
    if (panel?.isConnected) return panel;
    panel = document.createElement('section');
    panel.setAttribute('data-tatu-dica', 'painel');
    Object.assign(panel.style, {
      position: 'fixed', top: '76px', right: '12px', zIndex: '2147483647',
      width: '295px', maxWidth: 'calc(100vw - 24px)', maxHeight: 'calc(100vh - 90px)',
      overflowY: 'auto', padding: '10px 12px', color: '#fbefd2',
      background: '#1c1410', border: '2px solid #f6bd3a',
      borderRadius: '10px', font: '13px/1.45 system-ui, sans-serif',
      boxShadow: '0 4px 22px #0008', pointerEvents: 'auto', whiteSpace: 'normal'
    });

    // Cabeçalho com setinha e texto lado a lado
    const headerBar = document.createElement('div');
    Object.assign(headerBar.style, {
      display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px', cursor: 'pointer'
    });

    // Botão minimizar/restaurar painel (dentro do cabeçalho)
    const btnMin = document.createElement('button');
    btnMin.setAttribute('data-tatu-ui', 'btnMin');
    btnMin.textContent = '▲';
    Object.assign(btnMin.style, {
      width: '24px', height: '24px', padding: '0',
      color: '#fbefd2', background: '#473222', border: '1px solid #b89d77',
      borderRadius: '4px', cursor: 'pointer', fontSize: '14px', lineHeight: '1',
      display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: '0'
    });
    btnMin.addEventListener('click', () => {
      painelMinimizado = !painelMinimizado;
      atualizarEstadoMinimizacao();
    });
    headerBar.appendChild(btnMin);

    // Versão no canto (pequeno, não atrapalha o visual)
    const versaoLabel = document.createElement('span');
    versaoLabel.textContent = 'v1.7';
    Object.assign(versaoLabel.style, {
      fontSize: '10px', color: '#8a7358', marginLeft: 'auto', whiteSpace: 'nowrap'
    });
    headerBar.appendChild(versaoLabel);

    // Texto "Assistente ativo" dentro do cabeçalho
    const assistLabel = document.createElement('label');
    Object.assign(assistLabel.style, {
      display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 'bold', color: '#fbefd2', flex: '1'
    });
    const assistToggle = document.createElement('input');
    assistToggle.type = 'checkbox';
    assistToggle.setAttribute('data-tatu-ui', 'assistente');
    assistToggle.checked = assistenteAtivo;
    assistToggle.style.margin = '0';
    assistToggle.addEventListener('change', () => setAssistenteEnabled(assistToggle.checked));
    assistLabel.appendChild(assistToggle);
    assistLabel.appendChild(document.createTextNode('Assistente ativo'));
    headerBar.appendChild(assistLabel);

    panel.appendChild(headerBar);

    const msg = document.createElement('div');
    msg.setAttribute('data-tatu-ui', 'message');
    msg.style.whiteSpace = 'pre-line';
    panel.appendChild(msg);

    const menu = document.createElement('details');
    menu.style.marginTop = '9px';
    menu.style.borderTop = '1px solid #76634b';
    menu.style.paddingTop = '7px';
    const header = document.createElement('summary');
    header.textContent = 'BOT · Configurações';
    header.style.cursor = 'pointer';
    header.style.fontWeight = 'bold';
    menu.appendChild(header);
    const controls = document.createElement('div');
    controls.setAttribute('data-tatu-ui', 'controls');
    controls.style.display = 'grid';
    controls.style.gap = '7px';
    controls.style.marginTop = '8px';
    const label = document.createElement('label');
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.setAttribute('data-tatu-ui', 'enabled');
    toggle.style.marginRight = '8px';
    toggle.addEventListener('change', () => setBotEnabled(toggle.checked));
    label.append(toggle, 'Ativar bot');
    controls.appendChild(label);
    const modeLabel = document.createElement('label');
    modeLabel.textContent = 'Modo de operação';
    const mode = document.createElement('select');
    mode.setAttribute('data-tatu-ui', 'mode');
    Object.assign(mode.style, { display: 'block', width: '100%', padding: '5px',
      color: '#fbefd2', background: '#38291e', border: '1px solid #a68a63', borderRadius: '5px' });
    [['simular', 'Simulação (não clica)'], ['confirmar', 'Confirmar cada jogada'],
     ['automatico', 'Automático (joga sozinho)']].forEach(([value, text]) => {
      const opt = document.createElement('option');
      opt.value = value; opt.textContent = text; mode.appendChild(opt);
    });
    mode.value = bot.mode;
    mode.addEventListener('change', () => setBotMode(mode.value));
    modeLabel.appendChild(mode);
    controls.appendChild(modeLabel);
    const riskLabel = document.createElement('label');
    const riskCheckbox = document.createElement('input');
    riskCheckbox.type = 'checkbox';
    riskCheckbox.setAttribute('data-tatu-ui', 'risk');
    riskCheckbox.addEventListener('change', () => {
      bot.generation++;
      bot.allowRisk = riskCheckbox.checked;
      logBot('RISCO', bot.allowRisk ? 'Aceitar jogadas arriscadas' : 'Bloquear jogadas arriscadas');
      sayBot(bot.enabled ? 'Configuração alterada; aguardando turno' : 'Desligado', 0);
    });
    riskLabel.append(riskCheckbox, 'Permitir jogadas com risco de fuga');
    controls.appendChild(riskLabel);

    // ---------- Objetivos estratégicos ----------
    const objGrupo = document.createElement('div');
    objGrupo.style.marginTop = '8px';
    objGrupo.style.borderTop = '1px solid #76634b';
    objGrupo.style.paddingTop = '7px';
    const objTitulo = document.createElement('div');
    objTitulo.textContent = 'Objetivos (marque para priorizar)';
    objTitulo.style.fontWeight = 'bold';
    objTitulo.style.color = '#fbefd2';
    objTitulo.style.fontSize = '12px';
    objTitulo.style.marginBottom = '5px';
    objGrupo.appendChild(objTitulo);

    function mkObjCheckbox(key, texto) {
      const label = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.setAttribute('data-tatu-ui', key);
      cb.checked = bot.objetivos[key];
      cb.style.marginRight = '6px';
      cb.addEventListener('change', () => {
        bot.generation++;
        bot.objetivos[key] = cb.checked;
        logBot('OBJETIVO', `${key}: ${cb.checked}`);
        sayBot(bot.enabled ? 'Objetivo alterado; aguardando turno' : 'Desligado', 0);
        updateControls();
      });
      label.append(cb, texto);
      label.style.display = 'block';
      label.style.fontSize = '12px';
      label.style.color = '#dfc9aa';
      label.style.marginBottom = '3px';
      objGrupo.appendChild(label);
    }

    mkObjCheckbox('fecharTodos', 'Fechar todos os túneis (prioridade máxima)');
    mkObjCheckbox('semRisco', 'Apenas jogadas sem risco de fuga');
    mkObjCheckbox('cartaEsquerda', 'Usar carta mais à esquerda da mão primeiro');
    controls.appendChild(objGrupo);

    // ---------- Aprendizado ----------
    const aprGrupo = document.createElement('div');
    aprGrupo.style.marginTop = '10px';
    aprGrupo.style.borderTop = '1px solid #76634b';
    aprGrupo.style.paddingTop = '7px';
    const aprTitulo = document.createElement('div');
    aprTitulo.textContent = 'Aprendizado (histórico de partidas)';
    aprTitulo.style.fontWeight = 'bold';
    aprTitulo.style.color = '#fbefd2';
    aprTitulo.style.fontSize = '12px';
    aprTitulo.style.marginBottom = '5px';
    aprGrupo.appendChild(aprTitulo);

    const aprStats = document.createElement('div');
    aprStats.setAttribute('data-tatu-ui', 'aprendizadoStats');
    aprStats.style.fontSize = '11px';
    aprStats.style.color = '#dfc9aa';
    aprStats.style.marginBottom = '5px';
    aprStats.textContent = 'Sem histórico ainda.';
    aprGrupo.appendChild(aprStats);

    const aprRede = document.createElement('div');
    aprRede.setAttribute('data-tatu-ui', 'aprendizadoRede');
    aprRede.style.fontSize = '11px';
    aprRede.style.color = '#dfc9aa';
    aprRede.style.marginBottom = '5px';
    aprRede.textContent = 'Rede neural: não treinada';
    aprGrupo.appendChild(aprRede);

    const aprBotoes = document.createElement('div');
    aprBotoes.style.display = 'flex'; aprBotoes.style.gap = '5px'; aprBotoes.style.flexWrap = 'wrap';
    function mkAprButton(nome, chave, resultado) {
      const b = document.createElement('button');
      b.textContent = nome;
      b.setAttribute('data-tatu-ui', chave);
      Object.assign(b.style, { padding: '4px 7px', color: '#fbefd2', background: '#38291e',
        border: '1px solid #a68a63', borderRadius: '4px', cursor: 'pointer', fontSize: '11px' });
      b.addEventListener('click', () => {
        aprendizado.finalizarPartida(resultado);
        sayBot(`Resultado registrado: ${resultado}`, 0);
        updateControls();
      });
      aprBotoes.appendChild(b);
    }
    mkAprButton('✓ Vitória', 'aprVitoria', 'V');
    mkAprButton('✗ Derrota', 'aprDerrota', 'D');
    mkAprButton('– Empate', 'aprEmpate', 'E');

    // ---------- Evolução da rede neural ----------
    const aprEvolucao = document.createElement('div');
    aprEvolucao.setAttribute('data-tatu-ui', 'aprendizadoEvolucao');
    aprEvolucao.style.fontSize = '11px';
    aprEvolucao.style.color = '#dfc9aa';
    aprEvolucao.style.marginBottom = '5px';
    aprEvolucao.textContent = 'Evolução: aguardando dados.';
    aprGrupo.appendChild(aprEvolucao);

    // ---------- Exportar dados ----------
    const aprExport = document.createElement('div');
    aprExport.style.marginTop = '8px';
    aprExport.style.borderTop = '1px solid #76634b';
    aprExport.style.paddingTop = '7px';
    const aprExportTitulo = document.createElement('div');
    aprExportTitulo.textContent = 'Backup / Exportar';
    aprExportTitulo.style.fontWeight = 'bold';
    aprExportTitulo.style.color = '#fbefd2';
    aprExportTitulo.style.fontSize = '12px';
    aprExportTitulo.style.marginBottom = '5px';
    aprExport.appendChild(aprExportTitulo);

    const btnExportar = document.createElement('button');
    btnExportar.textContent = 'Exportar dados (JSON)';
    btnExportar.setAttribute('data-tatu-ui', 'exportar');
    Object.assign(btnExportar.style, { padding: '4px 8px', color: '#fbefd2', background: '#38291e',
      border: '1px solid #a68a63', borderRadius: '4px', cursor: 'pointer', fontSize: '11px',
      width: '100%', textAlign: 'left' });
    btnExportar.addEventListener('click', () => {
      exportarDados();
    });
    aprExport.appendChild(btnExportar);

    const btnLimpar = document.createElement('button');
    btnLimpar.textContent = 'Limpar memória do assistente';
    btnLimpar.setAttribute('data-tatu-ui', 'limpar');
    Object.assign(btnLimpar.style, { marginTop: '5px', padding: '4px 8px', color: '#fbefd2', background: '#472222',
      border: '1px solid #a66363', borderRadius: '4px', cursor: 'pointer', fontSize: '11px',
      width: '100%', textAlign: 'left' });
    btnLimpar.addEventListener('click', () => {
      if (confirm('Tem certeza que deseja apagar todo o histórico, pesos da rede e evolução? Isso não pode ser desfeito.')) {
        limparMemoria();
      }
    });
    aprExport.appendChild(btnLimpar);

    const inputImportar = document.createElement('input');
    inputImportar.type = 'file';
    inputImportar.accept = '.json';
    inputImportar.style.display = 'none';
    inputImportar.setAttribute('data-tatu-ui', 'inputImportar');
    inputImportar.addEventListener('change', (e) => {
      const arquivo = e.target.files?.[0];
      if (!arquivo) return;
      const leitor = new FileReader();
      leitor.onload = (ev) => {
        try {
          const dados = JSON.parse(ev.target.result);
          importarDados(dados);
        } catch (err) {
          alert('Arquivo inválido. Não foi possível importar.');
          console.error('[Importar] Erro:', err);
        }
        inputImportar.value = '';
      };
      leitor.readAsText(arquivo);
    });
    aprExport.appendChild(inputImportar);

    const btnImportar = document.createElement('button');
    btnImportar.textContent = 'Importar dados (JSON)';
    btnImportar.setAttribute('data-tatu-ui', 'importar');
    Object.assign(btnImportar.style, { marginTop: '5px', padding: '4px 8px', color: '#fbefd2', background: '#38291e',
      border: '1px solid #a68a63', borderRadius: '4px', cursor: 'pointer', fontSize: '11px',
      width: '100%', textAlign: 'left' });
    btnImportar.addEventListener('click', () => {
      inputImportar.click();
    });
    aprExport.appendChild(btnImportar);

    aprGrupo.appendChild(aprExport);

    aprGrupo.appendChild(aprBotoes);
    controls.appendChild(aprGrupo);
    const status = document.createElement('div');
    status.setAttribute('data-tatu-ui', 'status');
    status.setAttribute('role', 'status');
    controls.appendChild(status);
    const history = document.createElement('details');
    const historyTitle = document.createElement('summary');
    historyTitle.textContent = 'Últimas ações / diagnóstico';
    historyTitle.style.cursor = 'pointer';
    const historyList = document.createElement('pre');
    historyList.setAttribute('data-tatu-ui', 'history');
    Object.assign(historyList.style, { whiteSpace: 'pre-wrap', wordBreak: 'break-word',
      maxHeight: '180px', overflowY: 'auto', font: '11px/1.4 monospace', margin: '4px 0' });
    history.append(historyTitle, historyList);
    controls.appendChild(history);
    const actions = document.createElement('div');
    actions.style.display = 'flex'; actions.style.gap = '6px'; actions.style.flexWrap = 'wrap';
    function mkButton(name, key, click) {
      const b = document.createElement('button');
      b.textContent = name; b.setAttribute('data-tatu-ui', key);
      Object.assign(b.style, { padding: '6px 9px', color: '#fbefd2', background: '#473222',
        border: '1px solid #b89d77', borderRadius: '5px', cursor: 'pointer' });
      b.addEventListener('click', click); actions.appendChild(b); return b;
    }
    mkButton('Pausar', 'pause', () => toggleBotPause());
    mkButton('Executar esta jogada', 'confirm', () => runTurn(true));
    mkButton('Desligar', 'off', () => setBotEnabled(false));
    controls.appendChild(actions);
    const note = document.createElement('small');
    note.textContent = 'Desligado por padrão. Pausar cancela etapas futuras; uma jogada já enviada não pode ser desfeita.';
    note.style.color = '#dfc9aa';
    controls.appendChild(note);
    menu.appendChild(controls);
    panel.appendChild(menu);
    document.body.appendChild(panel);
    updateControls();
    atualizarEstadoMinimizacao();
    return panel;
  }

  function atualizarEstadoMinimizacao() {
    if (!panel?.isConnected) return;
    const btnMin = panel.querySelector('[data-tatu-ui="btnMin"]');
    const controls = panel.querySelector('[data-tatu-ui="controls"]');
    const menu = panel.querySelector('details');
    const msg = panel.querySelector('[data-tatu-ui="message"]');
    if (!btnMin || !controls || !menu) return;

    if (painelMinimizado) {
      panel.style.width = '48px';
      panel.style.padding = '8px 6px';
      panel.style.overflow = 'hidden';
      panel.style.borderRadius = '8px';
      btnMin.textContent = '▼';
      if (msg) msg.style.display = 'none';
      menu.style.display = 'none';
      controls.style.display = 'none';
    } else {
      panel.style.width = '295px';
      panel.style.padding = '10px 12px';
      panel.style.overflowY = 'auto';
      panel.style.borderRadius = '10px';
      btnMin.textContent = '▲';
      if (msg) msg.style.display = '';
      menu.style.display = '';
      controls.style.display = '';
    }
  }

  function updateControls() {
    if (!panel?.isConnected) return;
    const find = k => panel.querySelector(`[data-tatu-ui="${k}"]`);
    const assistToggle = find('assistente');
    if (assistToggle) assistToggle.checked = assistenteAtivo;
    find('enabled').checked = bot.enabled;
    find('mode').value = bot.mode;
    find('risk').checked = bot.allowRisk;
    find('fecharTodos').checked = bot.objetivos.fecharTodos;
    find('semRisco').checked = bot.objetivos.semRisco;
    find('cartaEsquerda').checked = bot.objetivos.cartaEsquerda;
    const aprStats = find('aprendizadoStats');
    if (aprStats) {
      const r = aprendizado.resumo();
      aprStats.textContent = `Jogadas: ${r.total} | Vitórias: ${r.vitorias} | Derrotas: ${r.derrotas} | Empates: ${r.empates}`;
    }
    const aprRede = find('aprendizadoRede');
    if (aprRede) {
      const dataTreino = redeUltimoTreino
        ? new Date(redeUltimoTreino).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
        : '—';
      const confianca = redeConfiancaMedia > 0 ? ` · confiança ${(redeConfiancaMedia * 100).toFixed(0)}%` : '';
      aprRede.textContent = redeTreinada
        ? `Rede neural: treinada ✓ · ${redeEpocas} épocas · ${redeJogadasTreino} jogadas · último treino ${dataTreino}${confianca}`
        : 'Rede neural: aguardando dados';
    }

    const aprEvolucao = find('aprendizadoEvolucao');
    if (aprEvolucao) {
      if (redeEvolucao.length === 0) {
        aprEvolucao.textContent = 'Evolução: aguardando dados.';
      } else {
        const ultima = redeEvolucao[redeEvolucao.length - 1];
        aprEvolucao.textContent =
          `Evolução: ${(ultima.taxaAcerto * 100).toFixed(1)}% acerto · ` +
          `confiança ${(redeConfiancaMedia * 100).toFixed(0)}% · ` +
          `melhor ${(redeMelhorTaxaAcerto * 100).toFixed(1)}% · ` +
          `seq. ${redeSequenciaVitorias}V · perda ${redeUltimaPerdaMedia.toFixed(3)}`;
      }
    }
    find('pause').textContent = bot.paused ? 'Retomar' : 'Pausar';
    find('pause').disabled = !bot.enabled || !assistenteAtivo;
    find('confirm').disabled = !bot.enabled || bot.paused || bot.busy || bot.mode !== 'confirmar' || !assistenteAtivo;
    find('status').textContent = `Status: ${bot.status}` + (bot.busy ? ` · passo ${bot.steps}` : '');
    find('history').textContent = bot.logs.slice(-7)
      .map(x => `${x.hora}  ${x.passo}${x.detalhe ? ': ' + x.detalhe : ''}`).join('\n') || 'Sem ações registradas.';
  }

  function showTarget(best) {
    const buttons = [...document.querySelectorAll('.mao button.carta')];
    buttons.forEach(button => {
      button.style.removeProperty('outline');
      button.style.removeProperty('outline-offset');
    });
    const chosen = buttons[best.cardPosition - 1];
    if (chosen) {
      chosen.style.outline = '4px solid #00cba9';
      chosen.style.outlineOffset = '2px';
    }

    const svg = document.querySelector('svg.mesa');
    if (!svg || !best.target) return;
    const group = document.createElementNS(SVGNS, 'g');
    group.setAttribute('data-tatu-dica', 'marcador');
    group.setAttribute('pointer-events', 'none');
    const ring = document.createElementNS(SVGNS, 'circle');
    ring.setAttribute('cx', String(best.target.x * 100 + 50));
    ring.setAttribute('cy', String(best.target.y * 100 + 50));
    ring.setAttribute('r', '43');
    ring.setAttribute('stroke', '#00ebba');
    ring.setAttribute('stroke-width', '8');
    ring.setAttribute('stroke-dasharray', '16 10');
    ring.setAttribute('fill', 'none');
    const text = document.createElementNS(SVGNS, 'text');
    text.setAttribute('x', String(best.target.x * 100 + 50));
    text.setAttribute('y', String(best.target.y * 100 + 61));
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('fill', '#ffffff');
    text.setAttribute('stroke', '#1c1410');
    text.setAttribute('stroke-width', '4');
    text.setAttribute('paint-order', 'stroke');
    text.setAttribute('font-size', '33');
    text.setAttribute('font-weight', 'bold');
    text.textContent = String(best.cardPosition);
    group.append(ring, text);
    svg.appendChild(group);
  }

  function show(game, analysis) {
    cleanVisuals();
    ensurePanel();
    if (!analysis.yourTurn) {
      messageView().textContent = 'TATU | ASSISTENTE\nAguardando sua vez. Nenhuma ação será executada.';
      return;
    }
    if (!analysis.best) {
      messageView().textContent = analysis.canSwap
        ? 'TATU | ASSISTENTE\nNenhuma carta encaixa. O jogo permite trocar as cartas.'
        : 'TATU | ASSISTENTE\nNão encontrei encaixes possíveis nesta rodada.';
      return;
    }
    const b = analysis.best;
    const cartasAnalisadas = new Set(analysis.ranked.map(r => r.card)).size;
    const top = analysis.ranked.slice(0, 3);
    const outras = top.slice(1).map((o, i) => {
      const risco = o.risk > 0 ? ' · RISCO de fuga' : '';
      const giro = o.rotationCount > 1
        ? ` · girar ${o.rotationIndex}/${o.rotationCount}`
        : '';
      return `  ${i + 2}. Carta ${o.cardPosition} → (${o.x},${o.y}) · abertos ${o.after}${risco}${giro}`;
    }).join('\n');
    messageView().textContent = 'TATU | SUGESTÃO\n' +
      `Cartas analisadas: ${cartasAnalisadas} (${analysis.ranked.length} posições/rotações)\n` +
      `Melhor: Carta ${b.cardPosition} (marcada em verde), túnel (${b.target?.x}, ${b.target?.y})\n` +
      `Túneis abertos: ${b.before} → ${b.after}\n` +
      (b.risk > 0
        ? 'ALERTA: não encontrei jogada sem risco de fuga!'
        : b.after === 0 ? 'Fecharia todos os túneis!' : 'Sem buraco isolado nesta jogada.') +
      (outras ? '\nOutras boas opções:\n' + outras : '') +
      (bot.enabled && bot.mode === 'automatico' && !bot.paused
        ? '\nBOT AUTOMÁTICO ATIVO: monitorando seu turno.'
        : '\nSugestão disponível para sua decisão.');
    showTarget(b);
  }

  function analyze(log = true) {
    if (!assistenteAtivo) {
      cleanVisuals();
      if (panel?.isConnected) {
        messageView().textContent = 'TATU | ASSISTENTE DESLIGADO\nMarque "Assistente ativo" para reativar.';
      }
      return null;
    }

    const game = findGame();
    if (!game) {
      cleanVisuals();
      messageView().textContent = 'TATU | ASSISTENTE\nPartida não localizada. Entre na mesa e execute TatuAssist.analisar().';
      if (log) console.warn('[TatuAssist] Não encontrei a partida em andamento.');
      return null;
    }
    const result = evaluate(game);
    show(game, result);
    if (log) {
      console.log('[TatuAssist] Sua vez?', result.yourTurn, '| Túneis abertos:', result.before);
      console.table(result.ranked.map((move, i) => ({
        ordem: i + 1,
        carta: move.cardPosition,
        x: move.x, y: move.y,
        giro: `${move.giro * 90}°`,
        rotacao: move.rotationCount > 1 ? `${move.rotationIndex}/${move.rotationCount}` : '—',
        abertosDepois: move.after,
        riscoDeFuga: move.risk ? 'SIM' : 'não'
      })));
      if (result.best) console.log('[TatuAssist] Melhor indicação:', {
        carta: result.best.cardPosition,
        alvo: result.best.target,
        girarAte: `${result.best.rotationIndex} de ${result.best.rotationCount}`
      });
    }
    return result;
  }

  function setAssistenteEnabled(enabled) {
    assistenteAtivo = Boolean(enabled);
    if (!assistenteAtivo) {
      bot.enabled = false;
      bot.paused = true;
      logBot('ASSISTENTE_DESLIGADO', 'Assistente e bot desativados');
      sayBot('Assistente desligado', 0);
    } else {
      logBot('ASSISTENTE_LIGADO', 'Assistente reativado');
      sayBot('Assistente ligado', 0);
    }
    updateControls();
    return { assistente: assistenteAtivo, bot: bot.enabled };
  }

  function setBotEnabled(enabled) {
    if (!assistenteAtivo) return getBotStatus();
    bot.generation++;
    bot.enabled = Boolean(enabled);
    bot.paused = !bot.enabled;
    bot.lastSimulated = null;
    logBot(bot.enabled ? 'BOT_ATIVADO' : 'BOT_DESLIGADO', bot.mode);
    sayBot(bot.enabled ? 'Ligado: aguardando estado' : 'Desligado', 0);
    return getBotStatus();
  }

  function setBotMode(mode) {
    if (!['simular', 'confirmar', 'automatico'].includes(mode)) throw Error('Modo inválido');
    bot.generation++;
    bot.mode = mode;
    bot.lastSimulated = null;
    logBot('MODO', mode);
    sayBot(bot.enabled ? `Modo ${mode}; aguardando turno` : 'Desligado', 0);
    return getBotStatus();
  }

  function toggleBotPause(force) {
    if (!bot.enabled || !assistenteAtivo) return getBotStatus();
    const paused = typeof force === 'boolean' ? force : !bot.paused;
    bot.generation++;
    bot.paused = paused;
    logBot(paused ? 'PAUSADO' : 'RETOMADO');
    sayBot(paused ? 'Pausado' : 'Aguardando próximo turno', 0);
    return getBotStatus();
  }

  function getBotStatus() {
    return { ligado: bot.enabled, pausado: bot.paused, modo: bot.mode, aceitarRisco: bot.allowRisk,
      executando: bot.busy, status: bot.status, passos: bot.steps,
      ultimasAcoes: bot.logs.slice(-12).map(item => ({ ...item })) };
  }

  function eligible(g, signature, generation) {
    return assistenteAtivo && bot.enabled && !bot.paused && generation === bot.generation &&
      g && g.fase === 'jogo' && g.vez === g.eu &&
      gameSignature(g) === signature && !document.querySelector('.cortina');
  }

  async function waitUntil(predicate, valid, ms = 1250) {
    const start = Date.now();
    while (Date.now() - start < ms) {
      if (!valid()) throw Error('Estado ou autorização mudou; execução interrompida');
      if (predicate()) return;
      await nap(70);
    }
    throw Error('A interface não confirmou o passo dentro do limite');
  }

  function ghostInfo() {
    const el = document.querySelector('svg.mesa g.fantasma');
    if (!el) return null;
    const transform = el.getAttribute('transform') || '';
    const match = transform.match(/translate\(\s*([-\d.]+)[ ,]+([-\d.]+)\s*\)\s*rotate\(\s*([-\d.]+)/);
    if (!match) return null;
    return { x: +match[1] / 100, y: +match[2] / 100, giro: ((+match[3] / 90) % 4 + 4) % 4 };
  }

  function samePlacement(a, b) {
    return !!a && !!b && a.x === b.x && a.y === b.y && a.giro === b.giro;
  }

  function chooseTarget(target) {
    const svg = document.querySelector('svg.mesa');
    if (!svg || !svg.isConnected || typeof svg.getScreenCTM !== 'function')
      throw Error('Tabuleiro SVG não encontrado');
    const matrix = svg.getScreenCTM();
    if (!matrix) throw Error('Transformação do tabuleiro indisponível');
    if (typeof DOMPoint !== 'function') throw Error('DOMPoint indisponível');
    const point = new DOMPoint(target.x * 100 + 50, target.y * 100 + 50)
      .matrixTransform(matrix);
    const rect = svg.getBoundingClientRect();
    if (point.x < rect.left || point.x > rect.right || point.y < rect.top || point.y > rect.bottom)
      throw Error('TUNEL_FORA_DA_TELA');
    const reactKey = Object.keys(svg).find(k => k.startsWith('__reactProps$'));
    const props = reactKey && svg[reactKey];
    if (typeof props?.onPointerDown !== 'function' || typeof props?.onPointerUp !== 'function')
      throw Error('Eventos de seleção do tabuleiro mudaram');
    const pointerId = 678901;
    const event = { button: 0, pointerId, clientX: point.x, clientY: point.y,
      currentTarget: { setPointerCapture() {} } };
    let pressed = false;
    try {
      props.onPointerDown(event);
      pressed = true;
      props.onPointerUp(event);
    } catch (error) {
      if (pressed && typeof props.onPointerCancel === 'function') {
        try { props.onPointerCancel(event); } catch (_) {}
      }
      throw error;
    }
  }

  function ghostTargetsCell(ghost, cell) {
    return !!ghost && cells(ghost).some(c => c.x === cell.x && c.y === cell.y);
  }

  async function focusTarget(target, valid) {
    if (!valid()) throw Error('Turno alterado antes de selecionar o túnel');
    if (ghostTargetsCell(ghostInfo(), target)) return;
    try {
      chooseTarget(target);
    } catch (error) {
      if (error.message !== 'TUNEL_FORA_DA_TELA') throw error;
      const fit = document.querySelector('button[aria-label="Ver a mesa toda"]');
      if (!fit || fit.disabled) throw Error('Túnel fora da tela; ajuste o zoom');
      logBot('AJUSTANDO_CAMERA', 'Ver a mesa toda');
      fit.click();
      await nap(250);
      if (!valid()) throw Error('Estado alterado ao ajustar a câmera');
      chooseTarget(target);
    }
    await waitUntil(() => ghostTargetsCell(ghostInfo(), target), valid, 2200);
  }

  function visibleCardMatches(best) {
    const cards = [...document.querySelectorAll('.mao button.carta')];
    return cards.length > best.cardPosition - 1 &&
      cards[best.cardPosition - 1].getAttribute('aria-pressed') === 'true';
  }

  async function placeBest(best, valid, markSubmitted) {
    sayBot('Selecionando carta', 1);
    const card = document.querySelectorAll('.mao button.carta')[best.cardPosition - 1];
    if (!card || card.disabled) throw Error('Carta indisponível');
    if (!visibleCardMatches(best)) card.click();
    await waitUntil(() => visibleCardMatches(best), valid, 2200);

    sayBot('Selecionando túnel', 2);
    if (!best.target) throw Error('A recomendação não contém o túnel');
    await focusTarget(best.target, valid);

    sayBot('Verificando orientação', 3);
    let ghost = ghostInfo();
    let attempts = 0;
    while (!samePlacement(ghost, best) && attempts < 4) {
      if (!valid()) throw Error('Estado alterado antes do giro');
      const btn = [...document.querySelectorAll('button')]
        .find(b => /^Girar(?:\s|$)/.test(b.textContent.trim()));
      if (!btn || btn.disabled) throw Error('Não é possível girar até a orientação solicitada');
      const previous = ghost;
      btn.click();
      await waitUntil(() => { const next = ghostInfo(); return !!next && !samePlacement(next, previous); }, valid, 2200);
      ghost = ghostInfo(); attempts++;
    }
    if (!samePlacement(ghost, best)) throw Error('Orientação exibida não corresponde à recomendação');
    if (!visibleCardMatches(best)) throw Error('A carta selecionada mudou');
    if (!valid()) throw Error('Estado mudou antes de cavar');

    const cave = [...document.querySelectorAll('button')]
      .find(b => /^Cavar(?:\s|$)/.test(b.textContent.trim()));
    if (!cave || cave.disabled) throw Error('Cavar indisponível na interface');
    sayBot('Enviando jogada', 4);
    markSubmitted();
    cave.click();
    logBot('CAVAR_ACIONADO', `carta ${best.cardPosition}; posição (${best.x},${best.y}); giro ${best.giro}`);
  }

  async function swapCards(valid, markSubmitted) {
    if (!valid()) throw Error('Não é sua vez');
    const b = [...document.querySelectorAll('button')]
      .find(el => el.textContent.trim() === 'Trocar as cartas' && !el.disabled);
    if (!b) throw Error('Troca não está disponível na interface');
    sayBot('Trocando cartas', 1);
    markSubmitted();
    b.click();
    logBot('TROCAR_ACIONADO');
  }

  async function runTurn(confirmed = false) {
    if (!bot.enabled || bot.paused || bot.busy || !assistenteAtivo) return;
    if (bot.mode === 'simular' || (bot.mode === 'confirmar' && !confirmed)) return;
    const game = findGame();
    const sig = gameSignature(game);
    if (!game || !eligible(game, sig, bot.generation) || sig === bot.lastSubmitted) return;
    const analysis = evaluate(game);
    if (!analysis.best && !analysis.canSwap) {
      sayBot('Sem jogada disponível', 0); return;
    }
    if (analysis.best?.risk > 0 && !bot.allowRisk) {
      logBot('RISCO', 'Recomendação arriscada; requer opção explícita');
      toggleBotPause(true);
      sayBot('Pausado: jogada arriscada', 0);
      return;
    }
    const generation = bot.generation;
    const mesaAntes = game.mesa.length;
    const handBefore = game.mao.slice();
    const valid = () => eligible(findGame(), sig, generation);
    bot.busy = true;
    const markSubmitted = () => { bot.lastSubmitted = sig; };
    try {
      if (!valid()) throw Error('Turno não confirmado');
      if (analysis.best) {
        aprendizado.registrarJogada(analysis.best);
        await placeBest(analysis.best, valid, markSubmitted);
      } else {
        await swapCards(valid, markSubmitted);
      }
      sayBot('Aguardando confirmação do jogo', 5);
      const start = Date.now();
      let confirmedResult = false;
      while (Date.now() - start < 4500) {
        if (bot.generation !== generation || bot.paused || !bot.enabled || !assistenteAtivo) break;
        const updated = findGame();
        if (updated && (updated.mesa.length > mesaAntes ||
            JSON.stringify(updated.mao) !== JSON.stringify(handBefore) ||
            updated.vez !== game.vez || updated.fase !== game.fase)) {
          confirmedResult = true; break;
        }
        await nap(85);
      }
      if (bot.generation === generation && bot.enabled && !bot.paused && assistenteAtivo) {
        if (confirmedResult) { logBot('CONFIRMADO'); sayBot('Jogada registrada', 0); }
        else { logBot('SEM_CONFIRMACAO', 'Não repetir jogada automaticamente');
          toggleBotPause(true); sayBot('Pausado: confirmação não recebida', 0); }
      }
    } catch (error) {
      logBot('ABORTADO', String(error.message || error));
      if (bot.generation === generation && bot.enabled && assistenteAtivo) {
        toggleBotPause(true);
        sayBot(`Pausado: ${error.message || error}`, 0);
      }
    } finally {
      bot.busy = false;
      updateControls();
    }
  }

  function botTick(game, signature) {
    if (!bot.enabled || bot.paused || bot.busy || !assistenteAtivo) return;
    if (document.visibilityState === 'hidden') {
      toggleBotPause(true);
      sayBot('Pausado: aba não está visível', 0);
      return;
    }
    // Aprendizado: iniciar nova partida quando for nossa vez
    if (game && game.fase === 'jogo' && game.vez === game.eu && !aprendizado.partidaAtiva) {
      aprendizado.iniciarPartida();
    }
    // Aprendizado: finalizar partida quando a vez sair ou o jogo deixar de estar em 'jogo'
    if (aprendizado.partidaAtiva && (!game || game.fase !== 'jogo' || game.vez !== game.eu)) {
      // Sem resultado definido pelo usuário ainda; marca como inconclusivo (apenas frequência)
      aprendizado.finalizarPartida(null);
    }
    if (!game || game.fase !== 'jogo' || game.vez !== game.eu) {
      if (bot.status !== 'Aguardando sua vez') sayBot('Aguardando sua vez', 0);
      return;
    }
    if (bot.mode === 'simular') {
      if (bot.lastSimulated === signature) return;
      bot.lastSimulated = signature;
      const outcome = evaluate(game);
      logBot('SIMULACAO', outcome.best
        ? `carta ${outcome.best.cardPosition}, alvo (${outcome.best.target?.x},${outcome.best.target?.y})`
        : outcome.canSwap ? 'Trocar as cartas' : 'Sem encaixe');
      sayBot('Simulação: confira a sugestão', 0);
    } else if (bot.mode === 'confirmar') {
      if (signature !== bot.lastSubmitted) sayBot('Pronto: confirme a jogada', 0);
    } else if (bot.mode === 'automatico' && signature !== bot.lastSubmitted) {
      void runTurn(false);
    }
  }

  function stop() {
    bot.generation++; bot.enabled = false; bot.paused = true;
    assistenteAtivo = false;
    painelMinimizado = false;
    if (timer !== null) clearInterval(timer);
    timer = null;
    if (aprendizado.partidaAtiva) {
      aprendizado.finalizarPartida(null);
    }
    aprendizado.salvar();
    cleanVisuals();
    panel?.remove();
    panel = null;
    if (window.TatuAssist?.parar === stop) delete window.TatuAssist;
  }

  window.TatuAssist = {
    analisar: () => analyze(true), parar: stop,
    assistente: {
      ligar: () => setAssistenteEnabled(true),
      desligar: () => setAssistenteEnabled(false),
      estado: () => ({ ativo: assistenteAtivo })
    },
    bot: {
      ligar: () => setBotEnabled(true),
      desligar: () => setBotEnabled(false),
      pausar: () => toggleBotPause(true),
      retomar: () => toggleBotPause(false),
      modo: setBotMode,
      executar: () => runTurn(true),
      estado: getBotStatus,
      diagnostico: () => bot.logs.map(x => ({ ...x }))
    },
    aprendizado: {
      estado: () => aprendizado.resumo(),
      rede: () => ({ treinada: redeTreinada }),
      finalizar: (resultado) => {
        aprendizado.finalizarPartida(resultado);
        updateControls();
        return aprendizado.resumo();
      }
    }
  };
  try {
    analyze(true);
  } catch (error) {
    console.warn('[TatuAssist] Falha na análise inicial:', error);
  }
  timer = setInterval(() => {
    try {
      const game = findGame();
      if (!game) { if (bot.enabled && bot.status !== 'Aguardando partida') sayBot('Aguardando partida', 0); return; }
      const signature = gameSignature(game);
      if (signature !== lastSignature || !panel?.isConnected) {
        lastSignature = signature;
        analyze(false);
      }
      botTick(game, signature);
    } catch (error) {
      console.warn('[TatuAssist] Falha na atualização:', error);
    }
  }, 900);
  console.log('[TatuAssist] Ativo. Abra BOT · Configurações no painel para simular, confirmar ou automatizar. Desligado por padrão.');
})();
