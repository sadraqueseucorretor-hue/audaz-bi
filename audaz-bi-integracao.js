// ====== INTEGRAÇÃO SALESFORCE — IMPORTAÇÃO AUTOMÁTICA (18/12/2026) ======
        // Recebe os relatórios de Prospecção, Agendamentos e Análises exportados do Salesforce (pela tela
        // normal, sem API) e processa com AS MESMAS funções da importação manual:
        //   Agendamentos → applyAgendamentosSalesforce (upsert por "Código do agendamento", AG-…)
        //   Prospecção   → applyProspeccaoLeadsCrm / applyProspeccaoLeadsC2S (upsert por OP-… / C2S-…)
        // Nada de cálculo novo: este módulo só valida o arquivo, escolhe a função certa, conta o que
        // entrou (novo / atualizado / sem mudança / ignorado) e guarda o histórico.
        //
        // Caminho do arquivo:
        //   robô (pasta no Mac, robo-salesforce/enviar_salesforce.py) ou botão do painel
        //     → Firestore importacoes/{id} (metadados, status "pendente") + importacoes/{id}/partes/{n} (base64)
        //     → BI do diretor logado pega da fila, valida, processa, grava o resultado no próprio doc
        //       e apaga as partes (o arquivo tem telefone/e-mail: não fica guardado na nuvem).
        // O robô não tem login de diretor: entra com uma CHAVE que só existe na regra do Firestore
        // e no Keychain do Mac. A chave só deixa CRIAR na fila (e o batimento do robô) — não lê nada.
        // A importação manual (botões de anexar) continua igual, como contingência.

        const INTEG_MAX_BYTES = 10 * 1024 * 1024;
        const INTEG_MAX_PARTES = 20;
        const INTEG_EXT = /\.(xlsx|xls|csv)$/i;
        const INTEG_TRAVA_MS = 4 * 60 * 1000;      // "processando" há mais que isso = travou/aba fechou no meio → volta pra fila
        const INTEG_LIMITE_MS = 3 * 60 * 1000;     // tempo máximo para processar 1 arquivo neste navegador
        const INTEG_ROBO_ONLINE_MS = 15 * 60 * 1000;
        // Colunas mínimas de cada relatório (sem acento, minúsculo). Faltou uma → erro, nada é gravado.
        const INTEG_TIPOS = {
            agendamentos: { nome: 'Agendamentos (Salesforce)', colunas: ['codigo do agendamento', 'data agendamento', 'corretor: nome completo'] },
            analises: { nome: 'Análises (Salesforce)', colunas: ['status analise banco', 'fid', 'corretor', 'conta', 'data de criacao'] },
            prospeccao: { nome: 'Prospecção (Salesforce)', colunas: ['nome da oportunidade', 'nome do corretor', 'data de criacao'] },
            'prospeccao-c2s': { nome: 'Prospecção (C2S)', colunas: ['id', 'usuario responsavel atual', 'status do lead', 'criado em'] }
        };

        let integUnsub = null, integRoboUnsub = null;
        let integDocs = [];             // últimos docs da fila/histórico (mais novo primeiro)
        let integRobo = null;           // batimento do robô (integracao/robo)
        let integRegraFalta = false;
        let integOcupado = false;       // este navegador está processando um arquivo agora
        const integJaTentei = new Map();   // id → quando este navegador tentou (não repete em menos de 1 min)
        // Promessa com limite de tempo: rede lenta/caída não pode travar a fila para sempre.
        const integComTempo = (prom, ms, oQue) => Promise.race([prom, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error(`${oQue}: demorou demais (sem resposta da internet)`), { tentarDeNovo: true })), ms))]);

        const integCol = () => fbDb.collection('importacoes');
        const integEsc = t => String(t == null ? '' : t).replace(/[&<>"']/g, ch => '&#' + ch.charCodeAt(0) + ';');
        const integChaveCol = c => stripDiacritics(String(c || '')).toLowerCase().replace(/\s+/g, ' ').trim();

        // ---------- leitura e validação do arquivo (não executa nada do conteúdo) ----------
        async function integSha256(bytes) {
            const h = await crypto.subtle.digest('SHA-256', bytes);
            return Array.from(new Uint8Array(h), b => b.toString(16).padStart(2, '0')).join('');
        }
        function integB64ParaBytes(b64) {
            const bin = atob(b64);
            const out = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
            return out;
        }
        function integBytesParaB64(bytes) {
            let s = '';
            for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
            return btoa(s);
        }
        // Confere extensão, tamanho e assinatura binária (xlsx = zip "PK", xls = OLE, csv = texto).
        function integValidarArquivo(nome, bytes) {
            if (!INTEG_EXT.test(nome || '')) return 'Extensão não aceita (só .xlsx, .xls ou .csv).';
            if (!bytes || !bytes.length) return 'Arquivo vazio.';
            if (bytes.length > INTEG_MAX_BYTES) return `Arquivo grande demais (${(bytes.length / 1048576).toFixed(1)} MB; limite 10 MB).`;
            const ext = nome.toLowerCase().split('.').pop();
            const b = bytes;
            if (ext === 'xlsx' && !(b[0] === 0x50 && b[1] === 0x4B)) return 'O arquivo diz ser .xlsx mas não é uma planilha do Excel.';
            if (ext === 'xls' && !(b[0] === 0xD0 && b[1] === 0xCF) && !(b[0] === 0x3C)) return 'O arquivo diz ser .xls mas não é uma planilha do Excel.';
            if (ext === 'csv') {
                const amostra = b.subarray(0, 4096);
                if (amostra.some(x => x === 0)) return 'O arquivo diz ser .csv mas tem conteúdo binário.';
            }
            return '';
        }
        // Vira { matriz (header:1), linhas (objetos) } do 1º aba. Só dados: SheetJS não roda macro nem fórmula externa.
        function integLerPlanilha(nome, bytes) {
            let wb;
            if (/\.csv$/i.test(nome)) {
                let texto;
                try { texto = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
                catch (e) { texto = new TextDecoder('windows-1252').decode(bytes); }
                texto = texto.replace(/^﻿/, '');
                // raw: datas ficam como texto ("18/12/2026") e quem interpreta é o mesmo dataLeadCrm da importação manual.
                wb = XLSX.read(texto, { type: 'string', raw: true });
            } else {
                wb = XLSX.read(bytes, { type: 'array', cellDates: true });
            }
            const ws = wb.Sheets[wb.SheetNames[0]];
            if (!ws) throw new Error('Planilha sem abas.');
            const matriz = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
            // Cabeçalho = 1ª linha com uma coluna conhecida (o "Relatório formatado" traz título e filtros antes).
            const conhecidas = new Set(['nome do corretor', 'nome da oportunidade', 'codigo do agendamento', 'usuario responsavel atual', 'status analise banco']);
            let iCab = matriz.findIndex(l => (l || []).some(c => conhecidas.has(integChaveCol(c))));
            if (iCab < 0) iCab = matriz.findIndex(l => (l || []).filter(c => String(c).trim()).length >= 3);
            const linhas = XLSX.utils.sheet_to_json(ws, { defval: '', raw: true, range: iCab > 0 ? iCab : 0 });
            return { matriz, linhas };
        }
        // Tipo do relatório pelas colunas (a mesma ordem de decisão do anexar manual).
        function integDetectarTipo(matriz, linhas) {
            if (ehExcelAgendamentosSf(matriz)) return 'agendamentos';
            if (ehExcelAnalisesSf(matriz)) return 'analises';
            if (ehExcelC2S(linhas)) return 'prospeccao-c2s';
            const cols = new Set(Object.keys((linhas || [])[0] || {}).map(integChaveCol));
            if (cols.has('nome do corretor') || cols.has('nome da oportunidade')) return 'prospeccao';
            return '';
        }
        function integColunasFaltando(tipo, matriz, linhas) {
            let cols;
            if (tipo === 'agendamentos') {
                const cab = matriz.find(l => (l || []).some(c => String(c).trim() === 'Código do agendamento')) || [];
                cols = new Set(cab.map(integChaveCol));
            } else if (tipo === 'analises') {
                const cab = matriz.find(l => (l || []).some(c => integChaveCol(c) === 'status analise banco')) || [];
                cols = new Set(cab.map(integChaveCol));
            } else cols = new Set(Object.keys((linhas || [])[0] || {}).map(integChaveCol));
            return INTEG_TIPOS[tipo].colunas.filter(c => !cols.has(c));
        }

        // ---------- processamento (reaproveita a importação manual) ----------
        // A Prospecção é gravada por mês juntando com o que já está carregado: antes de processar,
        // o que está neste navegador tem que ser exatamente o que está na nuvem — senão um mês
        // incompleto aqui sobrescreveria o mês inteiro lá.
        function integProspeccaoSincronizada() {
            if (!prospeccaoDocsNuvem || !prospeccaoLegadoLido) return false;
            return Object.keys(prospeccaoDocsNuvem).every(m => prospeccaoAplicada[m] === prospeccaoDocsNuvem[m].csvText && prospeccaoPorMes[m]);
        }
        function integRowsProspeccao() {
            const porId = {};
            Object.values(prospeccaoPorMes).forEach(m => ((m && m.rows) || []).forEach(r => {
                const c = Object.assign({}, r);
                if (c._CadastroOriginal) c['Cadastro'] = c._CadastroOriginal;
                delete c._MesComercialNorm; delete c._CadastroOriginal;
                if (c.ID) porId[c.ID] = c;
            }));
            return porId;
        }
        const integMudou = (nova, velha) => Object.keys(nova).some(k => String(nova[k] == null ? '' : nova[k]) !== String(velha[k] == null ? '' : velha[k]));
        // Chama a função manual e captura as linhas que ela aceitou (sem mexer nela): a função de
        // gravação é trocada só durante a chamada por uma que anota os argumentos e segue igual.
        function integCapturando(nomeFn, pegaLinhas, executar) {
            const original = window[nomeFn];
            let aceitas = null;
            window[nomeFn] = function () { aceitas = pegaLinhas(arguments); return original.apply(this, arguments); };
            let ok;
            try { ok = executar(); } finally { window[nomeFn] = original; }
            return { ok, aceitas: aceitas || [] };
        }
        // Retorna { tipo, lidas, novos, atualizados, semMudanca, ignorados, avisos[] } ou lança Error.
        async function integProcessarArquivo(nome, bytes, opts) {
            opts = opts || {};
            const invalido = integValidarArquivo(nome, bytes);
            if (invalido) throw new Error(invalido);
            await carregarSheetJs();
            let lido;
            try { lido = integLerPlanilha(nome, bytes); }
            catch (e) { throw new Error('Não foi possível ler a planilha: ' + (e && e.message || e)); }
            const tipo = integDetectarTipo(lido.matriz, lido.linhas);
            if (!tipo) throw new Error('Relatório não reconhecido: não é o de Agendamentos ("Código do agendamento"), o de Análises ("Status Análise Banco" + "FID") nem o de Prospecção ("Nome do corretor" / "Nome da oportunidade").');
            const faltam = integColunasFaltando(tipo, lido.matriz, lido.linhas);
            if (faltam.length) throw new Error(`${INTEG_TIPOS[tipo].nome}: faltam as colunas ${faltam.map(c => `"${c}"`).join(', ')}. Confira se o relatório exportado é o de sempre.`);
            const res = { tipo, lidas: 0, novos: 0, atualizados: 0, semMudanca: 0, ignorados: 0, avisos: [] };
            // Assinatura do CONTEÚDO (não dos bytes: o Excel exportado muda a cada exportação mesmo sem dado novo).
            const linhasDados = lido.matriz.filter(l => (l || []).some(c => String(c).trim()))
                .map(l => l.map(c => c instanceof Date ? c.toISOString().slice(0, 10) : String(c).trim()));
            const iCabSig = linhasDados.findIndex(l => l.some(c => INTEG_TIPOS[tipo].colunas.includes(integChaveCol(c))));
            res.conteudo = await integSha256(new TextEncoder().encode(tipo + (tipo === 'analises' ? '|obs2' : '') + '|' + isoDeData(new Date()) + '|' + JSON.stringify(linhasDados.slice(Math.max(0, iCabSig)))));
            if (opts.conteudoIgual && (await opts.conteudoIgual(tipo, res.conteudo))) { res.semMudancaTotal = true; return res; }

            if (tipo === 'agendamentos') {
                const iCab = lido.matriz.findIndex(l => (l || []).some(c => String(c).trim() === 'Código do agendamento'));
                const iId = lido.matriz[iCab].findIndex(c => String(c).trim() === 'Código do agendamento');
                res.lidas = lido.matriz.slice(iCab + 1).filter(l => /^AG-/i.test(String((l || [])[iId] || '').trim())).length;
                const antesLocal = Object.assign({}, agendaSalesforce);
                const antes = Object.assign({}, antesLocal, opts.agendaNuvem || {});
                const { aceitas } = integCapturando('enviarAgendaSfNuvem', a => Object.values(a[0] || {}), () => applyAgendamentosSalesforce(lido.matriz));
                aceitas.forEach(r => {
                    const v = antes[r.ID];
                    if (!v) res.novos++; else if (integMudou(r, v)) res.atualizados++; else res.semMudanca++;
                });
                res.ignorados = Math.max(0, res.lidas - aceitas.length);
                if (res.ignorados) res.avisos.push(`${res.ignorados} agendamento(s) sem data ou anteriores ao início da Agenda do Salesforce (mesma regra do anexar manual).`);
                // Nunca apagar por arquivo menor: todo agendamento que existia continua existindo.
                const sumiram = Object.keys(antesLocal).filter(id => !agendaSalesforce[id]).length;
                if (sumiram) res.avisos.push(`Conferência: ${sumiram} agendamento(s) que existiam não estão mais na base — verifique.`);
                return res;
            }

            if (tipo === 'analises') {
                const iCab = lido.matriz.findIndex(l => (l || []).some(c => integChaveCol(c) === 'status analise banco'));
                const iFid = lido.matriz[iCab].findIndex(c => integChaveCol(c) === 'fid');
                res.lidas = lido.matriz.slice(iCab + 1).filter(l => String((l || [])[iFid] || '').replace(/\D/g, '')).length;
                // O que já está na nuvem vale como "antes" (aba recém-aberta pode não ter recebido ainda).
                Object.keys(opts.analisesNuvem || {}).forEach(k => { if (!analisesSalesforce[k]) analisesSalesforce[k] = opts.analisesNuvem[k]; });
                const antes = Object.assign({}, analisesSalesforce);
                const { aceitas } = integCapturando('enviarAnalisesSfNuvem', a => Object.values(a[0] || {}), () => applyAnalisesSalesforce(lido.matriz));
                aceitas.forEach(r => {
                    const v = antes[r.FID];
                    if (!v) res.novos++; else if (integMudou(r, v)) res.atualizados++; else res.semMudanca++;
                });
                res.ignorados = Math.max(0, res.lidas - aceitas.length);
                if (res.ignorados) res.avisos.push(`${res.ignorados} análise(s) sem data ou criadas antes do início de Dezembro/2026 (antes disso vale só a planilha).`);
                return res;
            }

            if (!integProspeccaoSincronizada()) {
                const e = new Error('A Prospecção deste navegador ainda não terminou de sincronizar com a nuvem — o arquivo volta pra fila e é processado em seguida.');
                e.tentarDeNovo = true;
                throw e;
            }
            res.lidas = (lido.linhas || []).filter(l => Object.values(l).some(v => String(v).trim())).length;
            const antes = integRowsProspeccao();
            const fn = tipo === 'prospeccao-c2s' ? applyProspeccaoLeadsC2S : applyProspeccaoLeadsCrm;
            const { ok, aceitas } = integCapturando('gravarLeadsProspeccao', a => a[0] || [], () => fn(lido.linhas));
            aceitas.forEach(r => {
                const v = antes[r.ID];
                if (!v) res.novos++; else if (integMudou(r, v)) res.atualizados++; else res.semMudanca++;
            });
            res.ignorados = Math.max(0, res.lidas - aceitas.length);
            if (!ok && aceitas.length) throw new Error('A gravação da Prospecção recusou os leads (colunas fora do padrão).');
            if (res.ignorados) res.avisos.push(`${res.ignorados} linha(s) ignorada(s): sem data de criação, total/rodapé do relatório ou lead já importado por outro sistema (mesma regra do anexar manual).`);
            // Nunca apagar por arquivo menor: todo ID que existia continua existindo.
            const depois = integRowsProspeccao();
            const sumiram = Object.keys(antes).filter(id => !depois[id]).length;
            if (sumiram) res.avisos.push(`Conferência: ${sumiram} lead(s) que existiam não estão mais na base — verifique.`);
            return res;
        }

        // ---------- fila no Firestore ----------
        async function integBaixarPartes(id, meta) {
            const snap = await integCol().doc(id).collection('partes').get({ source: 'server' });
            const partes = [];
            snap.forEach(d => partes.push(Object.assign({ _id: d.id }, d.data() || {})));
            partes.sort((a, b) => (a.n || 0) - (b.n || 0));
            if (partes.length !== meta.partes) throw new Error(`Arquivo incompleto na fila (${partes.length} de ${meta.partes} partes).`);
            const bytes = integB64ParaBytes(partes.map(p => p.b64 || '').join(''));
            if (meta.sha256 && (await integSha256(bytes)) !== meta.sha256) throw new Error('Arquivo corrompido no envio (assinatura SHA-256 não confere).');
            return { bytes, partes };
        }
        async function integApagarPartes(id) {
            try {
                const snap = await integCol().doc(id).collection('partes').get();
                const batch = fbDb.batch();
                snap.forEach(d => batch.delete(d.ref));
                if (!snap.empty) await batch.commit();
            } catch (e) { console.warn('Integração: não apagou as partes de', id, e); }
        }
        async function integPegarDaFila(id) {
            const ref = integCol().doc(id);
            const uid = firebase.auth().currentUser && firebase.auth().currentUser.uid;
            return fbDb.runTransaction(async t => {
                const s = await t.get(ref);
                const v = s.exists ? s.data() : null;
                if (!v) return null;
                const travado = v.status === 'processando' && (Date.now() - (v.inicioEm || 0)) > INTEG_TRAVA_MS;
                if (v.status !== 'pendente' && !travado) return null;
                t.update(ref, { status: 'processando', inicioEm: Date.now(), processadoPor: uid || '', tentativas: (v.tentativas || 0) + 1 });
                return v;
            });
        }
        async function integProcessarDaFila(id) {
            const ref = integCol().doc(id);
            let meta;
            try { meta = await integPegarDaFila(id); } catch (e) { console.warn('Integração: fila', e); return; }
            if (!meta) return;
            const fim = dados => ref.update(Object.assign({ fimEm: Date.now(), chave: firebase.firestore.FieldValue.delete() }, dados)).catch(e => console.warn('Integração: resultado', e));
            try {
                if (!INTEG_EXT.test(meta.nome || '')) throw new Error('Extensão não aceita (só .xlsx, .xls ou .csv).');
                if (!(meta.partes >= 1 && meta.partes <= INTEG_MAX_PARTES)) throw new Error('Quantidade de partes inválida.');
                // Mesmo arquivo (mesmo conteúdo) já processado com sucesso → não reprocessa.
                if (meta.sha256) {
                    const dup = await integComTempo(integCol().where('sha256', '==', meta.sha256).where('status', '==', 'ok').limit(1).get(), 30000, 'Consulta de repetidos');
                    if (!dup.empty && dup.docs[0].id !== id) {
                        await fim({ status: 'duplicado', erro: `Mesmo conteúdo já processado em ${new Date(dup.docs[0].data().fimEm || 0).toLocaleString('pt-BR')} — ignorado.`, tipo: dup.docs[0].data().tipo || '' });
                        await integApagarPartes(id);
                        return;
                    }
                }
                const { bytes } = await integComTempo(integBaixarPartes(id, meta), 60000, 'Download do arquivo da fila');
                let agendaNuvem = {};
                try { const s = await integComTempo(docAgendaSf().get({ source: 'server' }), 20000, 'Agenda'); agendaNuvem = (s.exists && s.data().linhas) || {}; } catch (e) {}
                let analisesNuvem = {};
                try { const s = await integComTempo(docAnalisesSf().get({ source: 'server' }), 20000, 'Análises'); analisesNuvem = (s.exists && s.data().linhas) || {}; } catch (e) {}
                const conteudoIgual = async (tipo, conteudo) => {
                    const ult = integDocs.filter(d => d.tipo === tipo && d.status === 'ok' && d.conteudo).sort((a, b) => (b.fimEm || 0) - (a.fimEm || 0))[0];
                    return !!ult && ult.conteudo === conteudo;
                };
                const res = await integProcessarArquivo(meta.nome, bytes, { agendaNuvem, analisesNuvem, conteudoIgual });
                if (res.semMudancaTotal) {
                    await fim({ status: 'igual', tipo: res.tipo, conteudo: res.conteudo, erro: firebase.firestore.FieldValue.delete(), aviso: firebase.firestore.FieldValue.delete() });
                    await integApagarPartes(id);
                    return;
                }
                await fim({ status: 'ok', tipo: res.tipo, conteudo: res.conteudo, contagens: { lidas: res.lidas, novos: res.novos, atualizados: res.atualizados, semMudanca: res.semMudanca, ignorados: res.ignorados }, avisos: res.avisos.slice(0, 10), erro: firebase.firestore.FieldValue.delete() });
                await integApagarPartes(id);
            } catch (e) {
                const msg = String((e && e.message) || e).slice(0, 500);
                if (e && e.tentarDeNovo && (meta.tentativas || 0) < 30) {
                    integJaTentei.set(id, Date.now());
                    await ref.update({ status: 'pendente', aviso: msg }).catch(() => {});
                    return; // o intervalo de 30 s tenta de novo
                }
                console.warn('Integração: erro em', meta.nome, e);
                await fim({ status: 'erro', erro: msg });
                await integApagarPartes(id);
            }
        }
        const integPrecisaRodar = d => d.status === 'pendente' || (d.status === 'processando' && Date.now() - (d.inicioEm || 0) > INTEG_TRAVA_MS);
        async function integRodarFila() {
            if (integOcupado || !isDiretor || !fbDb) return;
            const pendentes = integDocs.filter(d => integPrecisaRodar(d) && Date.now() - (integJaTentei.get(d.id) || 0) > 60000)
                .sort((a, b) => (a.enviadoEm || 0) - (b.enviadoEm || 0));
            if (!pendentes.length) return;
            integOcupado = true;
            try {
                for (const d of pendentes) {
                    integJaTentei.set(d.id, Date.now());
                    try {
                        await integComTempo(integProcessarDaFila(d.id), INTEG_LIMITE_MS, 'Processamento');
                    } catch (e) {
                        // Travou: devolve à fila (este ou outro navegador tenta de novo) e segue para o próximo.
                        console.warn('Integração: processamento travou em', d.nome, e);
                        integCol().doc(d.id).update({ status: 'pendente', aviso: 'O processamento demorou demais e foi reiniciado.' }).catch(() => {});
                    }
                }
            } finally { integOcupado = false; integRenderPainel(); }
        }

        // Escuta a fila só no BI do diretor logado (link de gerente nunca processa).
        function iniciarIntegracao() {
            if ((typeof linkGerente !== 'undefined' && linkGerente) || !fbDb || typeof firebase === 'undefined' || !firebase.auth) return;
            firebase.auth().onAuthStateChanged(user => {
                if (integUnsub) { integUnsub(); integUnsub = null; }
                if (integRoboUnsub) { integRoboUnsub(); integRoboUnsub = null; }
                integDocs = []; integRobo = null;
                integAtualizarAlerta();
                if (!user) return;
                integUnsub = integCol().orderBy('enviadoEm', 'desc').limit(60).onSnapshot(snap => {
                    integRegraFalta = false;
                    integDocs = snap.docs.map(d => Object.assign({ id: d.id }, d.data() || {}));
                    integRenderPainel();
                    integRodarFila();
                }, err => { integRegraFalta = err && err.code === 'permission-denied'; integRenderPainel(); console.warn('Integração (fila):', err); });
                integRoboUnsub = fbDb.collection('integracao').doc('robo').onSnapshot(s => { integRobo = s.exists ? s.data() : null; integRenderPainel(); }, () => {});
            });
            // A Prospecção pode terminar de sincronizar depois que o arquivo chegou: tenta de novo.
            // A cada 30 s: retoma pendentes e itens travados em "processando" (sem depender de chegar arquivo novo).
            setInterval(() => { if (isDiretor && integDocs.some(integPrecisaRodar)) integRodarFila(); }, 30000);
        }

        // Botão do painel: manda o arquivo pela MESMA fila do robô (fica no histórico).
        async function integEnviarPeloPainel(evt) {
            const file = evt.target.files && evt.target.files[0];
            evt.target.value = '';
            if (!file) return;
            if (!isDiretor) { showToast('Entre como diretor para usar a fila.', true); return; }
            try {
                const bytes = new Uint8Array(await file.arrayBuffer());
                const invalido = integValidarArquivo(file.name, bytes);
                if (invalido) { showToast(invalido, true); return; }
                const sha = await integSha256(bytes);
                const b64 = integBytesParaB64(bytes);
                const TAM = 700000, partes = Math.ceil(b64.length / TAM);
                if (partes > INTEG_MAX_PARTES) { showToast('Arquivo grande demais para a fila.', true); return; }
                const id = `${Date.now()}-${sha.slice(0, 12)}`;
                const ref = integCol().doc(id);
                for (let i = 0; i < partes; i++) await ref.collection('partes').doc(String(i).padStart(3, '0')).set({ n: i, b64: b64.slice(i * TAM, (i + 1) * TAM) });
                await ref.set({ nome: file.name.slice(0, 200), tamanho: bytes.length, sha256: sha, partes, origem: 'painel', status: 'pendente', enviadoEm: Date.now() });
                showToast('Arquivo na fila — processando…');
            } catch (e) {
                console.warn('Integração (envio pelo painel):', e);
                showToast(e && e.code === 'permission-denied' ? 'Falta a regra da integração no Firebase (veja no painel).' : 'Não foi possível enviar o arquivo para a fila.', true);
            }
        }

        // ---------- painel de monitoramento (diretor) ----------
        const INTEG_ST = {
            pendente: ['Na fila', 'text-sky-300 border-sky-500/30 bg-sky-500/10'],
            processando: ['Processando', 'text-violet-300 border-violet-500/30 bg-violet-500/10'],
            ok: ['Processado', 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10'],
            duplicado: ['Repetido', 'text-slate-300 border-slate-500/30 bg-slate-500/10'],
            igual: ['Sem mudança', 'text-slate-400 border-slate-600/40 bg-slate-500/5'],
            erro: ['Erro', 'text-rose-300 border-rose-500/30 bg-rose-500/10']
        };
        const integData = ms => ms ? new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
        function integTipoNome(t) { return (INTEG_TIPOS[t] && INTEG_TIPOS[t].nome) || '—'; }
        function fecharIntegracao() { const m = document.getElementById('integracaoModal'); if (m) m.remove(); }
        function abrirIntegracao() {
            fecharIntegracao();
            const m = document.createElement('div');
            m.id = 'integracaoModal';
            m.className = 'fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center z-50 p-4';
            m.onclick = e => { if (e.target === m) fecharIntegracao(); };
            m.innerHTML = `<div class="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col">
                <div class="flex items-center justify-between px-5 py-4 border-b border-slate-800">
                    <div><h3 class="text-base font-black text-white"><i class="fa-solid fa-cloud-arrow-down text-sky-400 mr-2"></i>Integração Salesforce</h3>
                    <p class="text-[11px] text-slate-400">Relatórios de Prospecção, Agendamentos e Análises recebidos automaticamente e processados com as mesmas regras do anexar manual.</p></div>
                    <button onclick="fecharIntegracao()" class="text-slate-400 hover:text-white text-lg px-2"><i class="fa-solid fa-xmark"></i></button>
                </div>
                <div id="integCorpo" class="p-5 overflow-y-auto"></div>
            </div>`;
            document.body.appendChild(m);
            integRenderPainel();
        }
        // Chegou dado novo do Salesforce pela nuvem (o BI já redesenhou sozinho): avisa discretamente.
        const integCarregadoEm = Date.now();
        let integAvisoTimer = null;
        function integAvisarDadosNovos(fonte) {
            if (Date.now() - integCarregadoEm < 30000) return; // carga inicial ao abrir o BI não é "novidade"
            clearTimeout(integAvisoTimer);
            integAvisoTimer = setTimeout(() => {
                const h = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
                showToast(`Salesforce atualizado às ${h} — ${fonte}.`);
            }, 1500);
        }

        // Aviso no BI inteiro (fora do painel): robô pedindo login, com erro, sem sinal ou arquivo com erro.
        function integAlertaAtual() {
            if (!isDiretor || (typeof linkGerente !== 'undefined' && linkGerente)) return null;
            const r = integRobo || {};
            if (r.exportadorStatus === 'login') return { cor: 'amber', txt: 'Robô do Salesforce parado: o Salesforce pediu login. Entre na janela do robô no Mac (ícone do Chrome no Dock).' };
            if (r.exportadorStatus === 'bi-login') return { cor: 'amber', txt: 'Robô parado: a aba do BI no robô está sem login de diretor. Entre nela na janela do robô no Mac.' };
            if (r.exportadorEm && Date.now() - r.exportadorEm > 20 * 60 * 1000) return { cor: 'amber', txt: `Robô do Salesforce sem sinal desde ${integData(r.exportadorEm)} — o Mac está desligado/dormindo ou a janela do robô foi fechada. Os dados do Salesforce não estão atualizando.` };
            if (r.exportadorStatus === 'erro') return { cor: 'rose', txt: 'Robô do Salesforce com erro: ' + (r.exportadorDetalhe || 'veja o painel') };
            const e = integDocs.find(d => d.status === 'erro' && Date.now() - (d.enviadoEm || 0) < 3 * 3600 * 1000);
            const okDepois = e && integDocs.some(d => d.status === 'ok' && (d.enviadoEm || 0) > e.enviadoEm);
            if (e && !okDepois) return { cor: 'rose', txt: `Importação com erro (${e.nome}): ${e.erro || ''}` };
            return null;
        }
        // Status FIXO do Salesforce (topo do BI + barra lateral): verde conectado, amarelo login/sem sinal, vermelho erro.
        function integStatusSalesforce() {
            const r = integRobo || {};
            const conferido = integDocs.find(d => (d.status === 'ok' || d.status === 'igual') && d.fimEm);
            const hora = ms => ms ? new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
            const dataHora = ms => { if (!ms) return ''; const d = new Date(ms), hoje = new Date(); return d.toDateString() === hoje.toDateString() ? hora(ms) : integData(ms); };
            if (!integRobo && !integDocs.length) return integRegraFalta ? { cor: 'vermelho', curto: 'Salesforce: sem acesso à fila', longo: 'Falta a regra da integração no Firebase.' } : { cor: 'cinza', curto: 'Salesforce: verificando…', longo: 'Carregando o status da integração.' };
            if (r.exportadorStatus === 'login') return { cor: 'amarelo', curto: 'Salesforce: precisa de login', longo: 'O Salesforce pediu login/verificação. Entre na janela do robô que abriu no Mac.' };
            if (r.exportadorStatus === 'bi-login') return { cor: 'amarelo', curto: 'Salesforce: robô sem login no BI', longo: 'A aba do BI no robô está sem login de diretor. Entre na janela que abriu no Mac.' };
            if (!r.exportadorEm || Date.now() - r.exportadorEm > 20 * 60 * 1000) return { cor: 'amarelo', curto: `Salesforce: sem sinal${r.exportadorEm ? ' desde ' + dataHora(r.exportadorEm) : ''}`, longo: 'O robô não exporta há mais de 20 min: Mac desligado/dormindo ou sem internet. Ao ligar, atualiza sozinho.' };
            if (r.exportadorStatus === 'erro') return { cor: 'vermelho', curto: 'Salesforce: erro na exportação', longo: r.exportadorDetalhe || 'Veja o painel da integração.' };
            const erro = integDocs.find(d => d.status === 'erro');
            if (erro && (!conferido || (erro.enviadoEm || 0) > (conferido.enviadoEm || 0))) return { cor: 'vermelho', curto: 'Salesforce: erro na importação', longo: `${erro.nome}: ${erro.erro || ''}` };
            const preso = integDocs.find(d => d.status === 'processando' && Date.now() - (d.inicioEm || 0) > 5 * 60 * 1000);
            if (preso) return { cor: 'amarelo', curto: 'Salesforce: processamento atrasado', longo: `${preso.nome} está em processamento há mais de 5 min (é retomado sozinho).` };
            const ult = Math.max((conferido && conferido.fimEm) || 0, 0);
            return { cor: 'verde', curto: `Salesforce conectado${ult ? ' · ' + dataHora(ult) : ''}`, longo: `Exportação automática a cada 5 min. Última conferência: ${ult ? dataHora(ult) : '—'}.` };
        }
        function integAtualizarStatusFixo() {
            const chip = document.getElementById('sfStatusChip'), lat = document.getElementById('sfStatusLateral');
            const mostrar = isDiretor && !(typeof linkGerente !== 'undefined' && linkGerente);
            [chip, lat].forEach(el => { if (el) el.classList.toggle('hidden', !mostrar); });
            if (!mostrar) return;
            const st = integStatusSalesforce();
            [chip, lat].forEach(el => { if (!el) return; el.classList.remove('sf-chip-verde', 'sf-chip-amarelo', 'sf-chip-vermelho', 'sf-chip-cinza'); el.classList.add('sf-chip-' + st.cor); el.title = st.longo + ' — clique para detalhes'; });
            const t1 = document.getElementById('sfStatusChipTxt'); if (t1) t1.textContent = st.curto;
            const t2 = document.getElementById('sfStatusLateralTxt'); if (t2) t2.textContent = st.curto.replace(/^Salesforce:?\s*/, '') + (st.cor !== 'verde' ? ' — ' + st.longo : '');
        }
        function integAtualizarAlerta() {
            try { integAtualizarStatusFixo(); } catch (e) {}
            const a = integAlertaAtual();
            let el = document.getElementById('integAlerta');
            const fechado = (() => { try { return sessionStorage.getItem('integAlertaFechado'); } catch (e) { return null; } })();
            if (!a || fechado === a.txt) { if (el) el.remove(); const b = document.getElementById('btnIntegracao'); if (b) b.classList.remove('integ-btn-alerta'); return; }
            const b = document.getElementById('btnIntegracao'); if (b) b.classList.add('integ-btn-alerta');
            if (!el) { el = document.createElement('div'); el.id = 'integAlerta'; document.body.appendChild(el); }
            el.className = `integ-alerta integ-alerta-${a.cor}`;
            el.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i><span onclick="abrirIntegracao()">${integEsc(a.txt)}</span><button title="Esconder até mudar" onclick="try{sessionStorage.setItem('integAlertaFechado', ${integEsc(JSON.stringify(a.txt))})}catch(e){}; integAtualizarAlerta()"><i class="fa-solid fa-xmark"></i></button>`;
        }
        setInterval(() => { try { integAtualizarAlerta(); } catch (e) {} }, 60000);

        function integRenderPainel() {
            try { integAtualizarAlerta(); } catch (e) {}
            const el = document.getElementById('integCorpo');
            if (!el) return;
            if (!isDiretor) { el.innerHTML = '<p class="text-sm text-slate-400">Entre como diretor para ver a integração.</p>'; return; }
            const docs = integDocs;
            const okDocs = docs.filter(d => d.status === 'ok');
            const conferidos = docs.filter(d => d.status === 'ok' || d.status === 'igual');
            const ult = docs[0], ultOk = okDocs[0];
            const fila = docs.filter(d => d.status === 'pendente' || d.status === 'processando').length;
            const erros = docs.filter(d => d.status === 'erro').slice(0, 5);
            const roboMs = integRobo && integRobo.ultimoContato;
            const roboOn = roboMs && Date.now() - roboMs < INTEG_ROBO_ONLINE_MS;
            const ultTipo = t => okDocs.find(d => d.tipo === t || (t === 'prospeccao' && d.tipo === 'prospeccao-c2s'));
            const cartao = (titulo, valor, sub, cor) => `<div class="rounded-xl border border-slate-800 bg-slate-950/50 p-3"><div class="text-[10px] font-bold uppercase tracking-wider text-slate-500">${titulo}</div><div class="mt-1 text-sm font-black ${cor || 'text-white'}">${valor}</div><div class="text-[11px] text-slate-400 mt-0.5">${sub || ''}</div></div>`;
            const c = (ultOk && ultOk.contagens) || {};
            const regra = integRegraFalta ? `<div class="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-[12px] text-amber-100"><b>Falta 1 passo no Firebase.</b> A fila da integração ainda não está liberada. Clique em <b>Configurar robô</b> abaixo, gere a chave e cole a regra no Firebase Console → Firestore → Regras.</div>` : '';
            const linha = d => {
                const st = INTEG_ST[d.status] || [d.status || '—', 'text-slate-300 border-slate-600'];
                const k = d.contagens || {};
                const nums = d.status === 'ok' ? `<span class="text-emerald-300 font-bold">${k.novos || 0}</span> / <span class="text-sky-300 font-bold">${k.atualizados || 0}</span> / <span class="text-slate-400">${k.semMudanca || 0}</span> / <span class="text-amber-300">${k.ignorados || 0}</span>` : '—';
                const det = d.erro || d.aviso || (d.avisos || []).join(' ');
                return `<tr class="border-t border-slate-800/60 align-top">
                    <td class="px-2 py-1.5 whitespace-nowrap text-slate-400">${integData(d.enviadoEm)}</td>
                    <td class="px-2 py-1.5 text-slate-200 break-all">${integEsc(d.nome)}<div class="text-[10px] text-slate-500">${integEsc(d.origem === 'painel' ? 'enviado pelo painel' : d.origem === 'robo-navegador' ? 'robô do navegador' : 'robô (pasta)')}${d.tamanho ? ' · ' + Math.max(1, Math.round(d.tamanho / 1024)) + ' KB' : ''}</div></td>
                    <td class="px-2 py-1.5 whitespace-nowrap text-slate-300">${integEsc(integTipoNome(d.tipo))}</td>
                    <td class="px-2 py-1.5"><span class="inline-block text-[10px] font-bold border rounded px-1.5 py-0.5 ${st[1]}">${st[0]}</span></td>
                    <td class="px-2 py-1.5 whitespace-nowrap text-center">${nums}</td>
                    <td class="px-2 py-1.5 text-[11px] ${d.status === 'erro' ? 'text-rose-300' : 'text-slate-400'}">${integEsc(det)}</td>
                </tr>`;
            };
            el.innerHTML = regra + `
                <div class="grid grid-cols-2 md:grid-cols-4 gap-2.5 mb-4">
                    ${cartao('Robô', roboMs ? (roboOn ? '<i class="fa-solid fa-circle text-[8px] mr-1"></i>Ativo' : '<i class="fa-solid fa-circle text-[8px] mr-1"></i>Sem sinal') : 'Não configurado', roboMs ? `último sinal ${integData(roboMs)}${integRobo.maquina ? ' · ' + integEsc(integRobo.maquina) : ''}` : 'importação manual segue funcionando', roboMs ? (roboOn ? 'text-emerald-300' : 'text-amber-300') : 'text-slate-400')}
                    ${cartao('Última conferência', conferidos[0] ? integData(conferidos[0].fimEm) : '—', conferidos[0] ? `${integEsc(integTipoNome(conferidos[0].tipo))}${ultOk ? ' · última mudança ' + integData(ultOk.fimEm) : ''}` : 'nenhum arquivo processado ainda')}
                    ${cartao('Último arquivo', ult ? integEsc((INTEG_ST[ult.status] || [ult.status])[0]) : '—', ult ? integEsc(ult.nome) : '', ult && ult.status === 'erro' ? 'text-rose-300' : 'text-white')}
                    ${cartao('Fila', fila ? `${fila} arquivo(s)` : 'Vazia', integOcupado ? 'processando neste navegador…' : 'este navegador processa a fila enquanto estiver aberto', fila ? 'text-sky-300' : 'text-white')}
                </div>
                <div class="grid grid-cols-1 md:grid-cols-3 gap-2.5 mb-4">
                    ${cartao('Prospecção — última', ultTipo('prospeccao') ? integData(ultTipo('prospeccao').fimEm) : '—', ultTipo('prospeccao') ? integEsc(ultTipo('prospeccao').nome) : '')}
                    ${cartao('Agendamentos — último', ultTipo('agendamentos') ? integData(ultTipo('agendamentos').fimEm) : '—', ultTipo('agendamentos') ? integEsc(ultTipo('agendamentos').nome) : '')}
                    ${cartao('Análises — última', ultTipo('analises') ? integData(ultTipo('analises').fimEm) : '—', ultTipo('analises') ? integEsc(ultTipo('analises').nome) : '')}
                </div>
                ${integExportadorHtml()}
                ${ultOk ? `<div class="mb-4 rounded-xl border border-slate-800 bg-slate-950/40 p-3 text-[12px] text-slate-300">Último processamento (${integEsc(integTipoNome(ultOk.tipo))}): <b>${c.lidas || 0}</b> linhas lidas · <b class="text-emerald-300">${c.novos || 0}</b> novos · <b class="text-sky-300">${c.atualizados || 0}</b> atualizados · <b class="text-slate-400">${c.semMudanca || 0}</b> sem mudança · <b class="text-amber-300">${c.ignorados || 0}</b> ignorados</div>` : ''}
                ${erros.length ? `<div class="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/5 p-3"><div class="text-[11px] font-black uppercase tracking-wider text-rose-300 mb-1">Erros recentes</div>${erros.map(d => `<div class="text-[11px] text-rose-200"><b>${integData(d.enviadoEm)}</b> · ${integEsc(d.nome)}: ${integEsc(d.erro)}</div>`).join('')}</div>` : ''}
                <div class="flex flex-wrap gap-2 mb-3">
                    <input type="file" id="integArquivo" accept=".xlsx,.xls,.csv" class="hidden" onchange="integEnviarPeloPainel(event)">
                    <button onclick="document.getElementById('integArquivo').click()" class="lg-btn lg-btn-pri"><i class="fa-solid fa-file-arrow-up mr-1"></i>Enviar relatório pela fila</button>
                    <button onclick="integAlternarConfig()" class="lg-btn"><i class="fa-solid fa-robot mr-1"></i>Configurar robô</button>
                </div>
                <div id="integConfig" class="hidden mb-4"></div>
                <div class="rounded-xl border border-slate-800 overflow-x-auto">
                    <table class="w-full text-[11px]"><thead><tr class="text-[10px] uppercase tracking-wider text-slate-500 bg-slate-950">
                        <th class="text-left px-2 py-1.5">Recebido</th><th class="text-left px-2 py-1.5">Arquivo</th><th class="text-left px-2 py-1.5">Tipo</th><th class="text-left px-2 py-1.5">Status</th><th class="px-2 py-1.5 text-center whitespace-nowrap">Novos / Atual. / Iguais / Ignor.</th><th class="text-left px-2 py-1.5">Detalhe</th>
                    </tr></thead><tbody>${docs.length ? docs.map(linha).join('') : '<tr><td colspan="6" class="px-3 py-4 text-center text-slate-500">Nenhum arquivo recebido ainda.</td></tr>'}</tbody></table>
                </div>
                <p class="mt-3 text-[11px] text-slate-500">O conteúdo do arquivo é apagado da nuvem logo depois de processado (fica só o resultado). A importação manual pelos botões de Prospecção e Agendamentos continua disponível.</p>`;
            if (integConfigAberta) integRenderConfig();
        }
        // Robô de navegador (robo-salesforce/exportar_salesforce.py): exporta pela tela do Salesforce e
        // avisa aqui pelos campos exportador* do mesmo doc integracao/robo.
        function integExportadorHtml() {
            const r = integRobo || {};
            if (!r.exportadorEm) return '';
            const st = r.exportadorStatus;
            if (st === 'bi-login') return `<div class="mb-4 rounded-xl border p-3 text-[12px] border-amber-500/40 bg-amber-500/10 text-amber-100"><b><i class="fa-solid fa-key mr-1"></i>A aba do BI na janela do robô está sem login</b> · ${integData(r.exportadorEm)}<div class="text-[11px]">Na janela do Chrome do robô, abra a aba do AUDAZ BI e entre como diretor. Até lá, a fila só é processada com o seu BI aberto.</div></div>`;
            const cor = st === 'ok' ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-200' : st === 'login' ? 'border-amber-500/40 bg-amber-500/10 text-amber-100' : 'border-rose-500/30 bg-rose-500/5 text-rose-200';
            const tit = st === 'ok' ? '<i class="fa-solid fa-circle-check mr-1"></i>Exportação automática funcionando' : st === 'login' ? '<i class="fa-solid fa-key mr-1"></i>O Salesforce pediu login de novo' : '<i class="fa-solid fa-triangle-exclamation mr-1"></i>Exportação automática com erro';
            const ajuda = st === 'login' ? '<div class="mt-1 text-[11px]">No Mac, rode no Terminal: <code class="select-all">~/.audaz-robo/venv/bin/python ~/.audaz-robo/exportar_salesforce.py --login</code> e entre no Salesforce na janela que abrir.</div>' : '';
            return `<div class="mb-4 rounded-xl border p-3 text-[12px] ${cor}"><b>${tit}</b> · ${integData(r.exportadorEm)}<div class="text-[11px] opacity-90">${integEsc(r.exportadorDetalhe || '')}</div>${ajuda}</div>`;
        }
        let integConfigAberta = false, integChaveGerada = '';
        function integAlternarConfig() { integConfigAberta = !integConfigAberta; integRenderPainel(); const c = document.getElementById('integConfig'); if (c) c.classList.toggle('hidden', !integConfigAberta); }
        function integGerarChave() {
            const b = new Uint8Array(24); crypto.getRandomValues(b);
            integChaveGerada = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
            integRenderConfig();
        }
        function integRegraTexto(chave) {
            return `match /importacoes/{id} {
  allow read, update, delete: if request.auth != null;
  allow create: if request.auth != null
    || (request.resource.data.chave == '${chave}'
        && request.resource.data.status == 'pendente'
        && request.resource.data.partes is int
        && request.resource.data.partes <= ${INTEG_MAX_PARTES});
  match /partes/{n} {
    allow read, delete: if request.auth != null;
    allow create: if request.auth != null
      || (request.resource.data.chave == '${chave}'
          && request.resource.data.b64 is string
          && request.resource.data.b64.size() <= 900000);
  }
}
match /integracao/{doc} {
  allow read: if request.auth != null;
  allow write: if request.auth != null
    || (doc == 'robo' && request.resource.data.chave == '${chave}');
}`;
        }
        function integRenderConfig() {
            const c = document.getElementById('integConfig');
            if (!c) return;
            c.classList.toggle('hidden', !integConfigAberta);
            const k = integChaveGerada;
            c.innerHTML = `<div class="rounded-xl border border-sky-500/30 bg-sky-500/5 p-4 text-[12px] text-slate-200 space-y-3">
                <p><b>Como funciona:</b> o robô fica no Mac e vigia a pasta <b>~/AUDAZ Salesforce</b>. Todo relatório exportado do Salesforce (pela tela normal, botão Exportar) salvo nessa pasta é enviado para a fila e este BI processa sozinho. Nada de API do Salesforce, nada de senha do Salesforce no robô.</p>
                <p><b>1.</b> ${k ? 'Chave gerada (não fica salva em lugar nenhum além dos passos abaixo):' : 'Gere a chave do robô:'} <button onclick="integGerarChave()" class="lg-btn ml-1"><i class="fa-solid fa-key mr-1"></i>${k ? 'Gerar outra' : 'Gerar chave'}</button></p>
                ${k ? `<div><b>2.</b> Firebase Console → Firestore → Regras: cole este bloco junto das outras regras e clique em <b>Publicar</b>:<pre class="mt-1.5 p-2 rounded bg-slate-950 text-[10px] text-emerald-300 whitespace-pre-wrap select-all">${integEsc(integRegraTexto(k))}</pre></div>
                <div><b>3.</b> No Terminal do Mac, guarde a chave no Keychain:<pre class="mt-1.5 p-2 rounded bg-slate-950 text-[10px] text-emerald-300 whitespace-pre-wrap select-all">security add-generic-password -U -s audaz-bi-robo -a audaz -w ${integEsc(k)}</pre></div>
                <div><b>4.</b> Ligue o robô (fica rodando sozinho, inclusive depois de reiniciar o Mac):<pre class="mt-1.5 p-2 rounded bg-slate-950 text-[10px] text-emerald-300 whitespace-pre-wrap select-all">python3 "$HOME/Library/Mobile Documents/com~apple~CloudDocs/BI - AUDAZ/robo-salesforce/enviar_salesforce.py" --instalar</pre></div>
                <p class="text-[11px] text-slate-400">Trocar a chave: gere outra, cole a regra nova e rode o passo 3 de novo. A chave antiga para de funcionar na hora.</p>` : ''}
            </div>`;
        }
