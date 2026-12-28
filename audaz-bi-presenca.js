        // ====== PRESENÇA DOS CORRETORES (28/12/2026, só diretor) ======
        // Organização pessoal do gestor: marcar, por dia, quem veio, chegou atrasado, faltou, teve
        // falta justificada ou estava de folga — e medir isso no mês comercial.
        // Pessoas = estrutura ativa do organograma (visaoEstrutura: gerente + integrantes, na ordem
        // e cor de cada equipe). Cada marcação é guardada pela chave da pessoa (orgPersonKey), então
        // renomear acento/caixa não perde o histórico.
        // Nuvem: privado/presenca-AAAA-MM = { dias: { 'AAAA-MM-DD': { chave: { s, o, em } } } } — área
        // protegida (só com login), um documento por mês do calendário pra nunca chegar perto do
        // limite de 1 MB. Cópia local neste navegador.
        // Sincronização: a nuvem manda. Só o que ESTE navegador gravou e a nuvem ainda não confirmou
        // (fila presencaPend, inclusive remoções) é reaplicado — assim uma marcação apagada em outro
        // aparelho não "ressuscita".
        // % de presença = (Presente + Atraso) ÷ (Presente + Atraso + Falta). Justificada e Folga não
        // entram na conta; dia sem marcação também não. Pontualidade = Presente ÷ (Presente + Atraso).
        const PRESENCA_STATUS = {
            P: { rot: 'Presente', bt: 'Veio', curto: 'P', ico: 'fa-check', cls: 'pr-p' },
            A: { rot: 'Atraso', bt: 'Atraso', curto: 'A', ico: 'fa-clock', cls: 'pr-a' },
            F: { rot: 'Falta', bt: 'Falta', curto: 'F', ico: 'fa-xmark', cls: 'pr-f' },
            J: { rot: 'Justificada', bt: 'Justif.', curto: 'J', ico: 'fa-file-medical', cls: 'pr-j' },
            L: { rot: 'Folga', bt: 'Folga', curto: 'FG', ico: 'fa-mug-hot', cls: 'pr-l' }
        };
        const PRESENCA_ORDEM = ['P', 'A', 'F', 'J', 'L'];
        const PRESENCA_FUTURO_OK = ['J', 'L']; // dia futuro: só dá pra lançar folga ou justificada
        let presencas = {};             // 'AAAA-MM-DD' -> { chave: { s, o, em } }
        let presencaPend = {};          // 'AAAA-MM-DD|chave' -> valor | null (ainda não confirmado na nuvem)
        let presencaModo = 'dia';       // 'dia' | 'mes'
        let presencaDataSel = null;     // 'AAAA-MM-DD'
        let presencaMesSel = null;      // 'Dezembro/2026' (só o modo Mês usa)
        const presencaUnsubs = {};      // 'AAAA-MM' -> unsubscribe
        const presencaErroEm = {};      // 'AAAA-MM' -> quando a escuta falhou (Infinity = sem permissão)
        let presencaUser = null;
        let presencaDesfazer = null;    // { rot, itens: [[iso, chave, valorAnterior]] }

        const LS_PRESENCAS = () => `${typeof appId !== 'undefined' ? appId : 'audaz-bi-v1'}-presencas`;
        const LS_PRESENCAS_PEND = () => LS_PRESENCAS() + '-pend';
        try { presencas = JSON.parse(localStorage.getItem(LS_PRESENCAS()) || '{}') || {}; } catch (e) { presencas = {}; }
        try { presencaPend = JSON.parse(localStorage.getItem(LS_PRESENCAS_PEND()) || '{}') || {}; } catch (e) { presencaPend = {}; }
        function salvarPresencasLocal() { try { localStorage.setItem(LS_PRESENCAS(), JSON.stringify(presencas)); } catch (e) {} }
        function salvarPresencaPend() { try { localStorage.setItem(LS_PRESENCAS_PEND(), JSON.stringify(presencaPend)); } catch (e) {} }
        const docPresencaMes = ym => fbDb.collection('privado').doc('presenca-' + ym);

        const prIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const prData = iso => new Date(iso + 'T00:00:00');
        const prHoje = () => prIso(new Date());
        const prBr = iso => iso.split('-').reverse().join('/');
        function prSomaDias(iso, n) { const d = prData(iso); d.setDate(d.getDate() + n); return prIso(d); }
        function prDiasEntre(ini, fim) { const out = []; let d = ini; let guard = 0; while (d <= fim && guard++ < 100) { out.push(d); d = prSomaDias(d, 1); } return out; }
        const PR_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
        // Argumento seguro dentro de onclick="f('...')": encodeURIComponent não escapa ' ( ) ! *.
        const prArg = s => encodeURIComponent(String(s)).replace(/['()!*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

        // ----- Nuvem -----
        // Escuta os meses do calendário que a tela precisa: o mês comercial de hoje (ficha do
        // organograma), o do dia escolhido e o do mês em exibição na grade. Os outros são fechados.
        function presencaMesesNecessarios() {
            const set = new Set(), addJanela = m => { if (m) prDiasEntre(m.inicio, m.fim).forEach(d => set.add(d.slice(0, 7))); };
            set.add(prHoje().slice(0, 7));
            if (presencaDataSel) set.add(presencaDataSel.slice(0, 7));
            addJanela(presencaMesDaData(prHoje()));
            addJanela(presencaMesComercial());
            return set;
        }
        function presencaGarantirEscuta() {
            if (!presencaUser || typeof fbDb === 'undefined' || !fbDb) return;
            const precisa = presencaMesesNecessarios();
            Object.keys(presencaUnsubs).forEach(ym => { if (!precisa.has(ym)) { try { presencaUnsubs[ym](); } catch (e) {} delete presencaUnsubs[ym]; } });
            precisa.forEach(ym => {
                if (presencaUnsubs[ym]) return;
                if (presencaErroEm[ym] && Date.now() - presencaErroEm[ym] < 30000) return; // espera antes de tentar de novo
                presencaUnsubs[ym] = docPresencaMes(ym).onSnapshot(snap => {
                    const dias = (snap.exists && snap.data() && snap.data().dias) || {};
                    Object.keys(presencas).filter(d => d.slice(0, 7) === ym).forEach(d => { delete presencas[d]; });
                    Object.keys(dias).forEach(d => { presencas[d] = Object.assign({}, dias[d]); });
                    // Reaplica só o que este navegador ainda não conseguiu confirmar na nuvem.
                    Object.keys(presencaPend).filter(k => k.slice(0, 7) === ym).forEach(k => {
                        const d = k.slice(0, 10), c = k.slice(11), v = presencaPend[k];
                        if (v) (presencas[d] = presencas[d] || {})[c] = v;
                        else if (presencas[d]) { delete presencas[d][c]; if (!Object.keys(presencas[d]).length) delete presencas[d]; }
                    });
                    salvarPresencasLocal();
                    if (presencaErroNuvem && !(snap.metadata && snap.metadata.fromCache)) presencaErroNuvem = '';
                    if (activeView === 'presenca') renderPresenca();
                }, err => {
                    console.warn('Presença (nuvem):', err);
                    delete presencaUnsubs[ym];
                    presencaErroEm[ym] = err && err.code === 'permission-denied' ? Infinity : Date.now();
                    presencaAvisoNuvem(err);
                });
            });
        }
        // Envia a fila de pendências (no login e quando a conexão volta).
        function presencaEnviarPendentes() {
            if (!presencaUser || typeof fbDb === 'undefined' || !fbDb) return;
            const porMes = {};
            Object.keys(presencaPend).forEach(k => { const ym = k.slice(0, 7); (porMes[ym] = porMes[ym] || []).push(k); });
            Object.keys(porMes).forEach(ym => presencaEnviarMes(ym, porMes[ym].map(k => [k.slice(0, 10), k.slice(11), presencaPend[k]])));
        }
        function presencaEnviarMes(ym, itens) {
            const del = firebase.firestore.FieldValue.delete(), dias = {};
            itens.forEach(([d, c, v]) => { (dias[d] = dias[d] || {})[c] = v || del; });
            docPresencaMes(ym).set({ dias, _updatedAt: Date.now() }, { merge: true }).then(() => {
                itens.forEach(([d, c, v]) => { const k = d + '|' + c; if (k in presencaPend && JSON.stringify(presencaPend[k]) === JSON.stringify(v)) delete presencaPend[k]; });
                salvarPresencaPend();
                if (presencaErroNuvem) { presencaErroNuvem = ''; if (activeView === 'presenca') renderPresenca(); }
            }).catch(presencaAvisoNuvem);
        }
        function iniciarPresencaNuvem(user) {
            presencaUser = user || null;
            Object.keys(presencaUnsubs).forEach(ym => { try { presencaUnsubs[ym](); } catch (e) {} delete presencaUnsubs[ym]; });
            Object.keys(presencaErroEm).forEach(ym => delete presencaErroEm[ym]);
            presencaErroNuvem = '';
            if (!user) {
                // Saiu do login: a marcação é dado da equipe, não fica exposta neste navegador.
                if (Object.keys(presencaPend).length) console.warn(`Presença: ${Object.keys(presencaPend).length} marcação(ões) ainda não tinham subido para a nuvem e foram descartadas no logout.`);
                presencas = {}; presencaPend = {}; presencaDesfazer = null;
                try { localStorage.removeItem(LS_PRESENCAS()); localStorage.removeItem(LS_PRESENCAS_PEND()); } catch (e) {}
                return;
            }
            presencaEnviarPendentes();
            presencaGarantirEscuta();
        }
        // Meses Comerciais chegam da nuvem depois do login — reabre a escuta com as janelas certas.
        setTimeout(function () { if (presencaUser) presencaGarantirEscuta(); }, 8000);
        window.addEventListener('online', function () { presencaEnviarPendentes(); Object.keys(presencaErroEm).forEach(ym => { if (presencaErroEm[ym] !== Infinity) delete presencaErroEm[ym]; }); presencaGarantirEscuta(); });
        let presencaErroNuvem = '';
        function presencaAvisoNuvem(err) {
            const msg = err && err.code === 'permission-denied'
                ? 'A nuvem recusou a presença (regra do Firebase). As marcações ficam só neste navegador até liberar privado/* para quem está logado.'
                : 'Sem conexão com a nuvem agora — as marcações ficam neste navegador e sobem quando voltar.';
            if (msg === presencaErroNuvem) return;
            presencaErroNuvem = msg;
            if (activeView === 'presenca') renderPresenca();
        }

        // ----- Leitura / gravação -----
        function presencaDe(iso, chave) { return (presencas[iso] && presencas[iso][chave]) || null; }
        // Aplica várias mudanças de uma vez: memória + local + fila + UMA gravação por mês na nuvem.
        // Guarda o estado anterior pra "Desfazer".
        function presencaAplicar(mudancas, rotDesfazer) {
            if (!isDiretor) { showToast('Entre como diretor para marcar presença.', true); return false; }
            if (!mudancas.length) return false;
            const anteriores = [], porMes = {};
            mudancas.forEach(([iso, chave, valor]) => {
                anteriores.push([iso, chave, presencaDe(iso, chave)]);
                presencas[iso] = presencas[iso] || {};
                if (valor) presencas[iso][chave] = valor; else delete presencas[iso][chave];
                if (!Object.keys(presencas[iso]).length) delete presencas[iso];
                presencaPend[iso + '|' + chave] = valor || null;
                (porMes[iso.slice(0, 7)] = porMes[iso.slice(0, 7)] || []).push([iso, chave, valor || null]);
            });
            salvarPresencasLocal(); salvarPresencaPend();
            if (typeof fbDb !== 'undefined' && fbDb && presencaUser) Object.keys(porMes).forEach(ym => presencaEnviarMes(ym, porMes[ym]));
            presencaDesfazer = rotDesfazer ? { rot: rotDesfazer, itens: anteriores, em: Date.now() } : null;
            return true;
        }
        function presencaDesfazerUltima() {
            const u = presencaDesfazer; if (!u) return;
            presencaAplicar(u.itens, null);
            presencaDesfazer = null;
            showToast('Desfeito.');
            renderPresenca();
        }
        const prNovo = (s, atual) => ({ s, o: (atual && atual.o) || '', em: Date.now() });
        function presencaPodeNoDia(iso, s) {
            if (iso > prHoje() && !PRESENCA_FUTURO_OK.includes(s)) { showToast('Dia futuro: só dá para lançar Folga ou Justificada.', true); return false; }
            return true;
        }
        function presencaMarcar(chaveEnc, s) {
            const chave = decodeURIComponent(chaveEnc), iso = presencaDataSel || prHoje();
            const atual = presencaDe(iso, chave);
            if (atual && atual.s === s) presencaAplicar([[iso, chave, null]], 'Desmarcação'); // clicar de novo desmarca
            else { if (!presencaPodeNoDia(iso, s)) return; presencaAplicar([[iso, chave, prNovo(s, atual)]], 'Marcação'); }
            renderPresenca();
        }
        // Toque na foto/nome do crachá = Presente (o caso mais comum).
        function presencaToqueCracha(chaveEnc) {
            const chave = decodeURIComponent(chaveEnc), iso = presencaDataSel || prHoje();
            const atual = presencaDe(iso, chave);
            if (atual) return; // já marcado: troca pelos botões
            if (!presencaPodeNoDia(iso, 'P')) return;
            presencaAplicar([[iso, chave, prNovo('P', null)]], 'Marcação');
            renderPresenca();
        }
        function presencaObs(chaveEnc, nomeEnc) {
            const chave = decodeURIComponent(chaveEnc), iso = presencaDataSel || prHoje();
            const atual = presencaDe(iso, chave);
            if (!atual) { showToast('Marque o status antes de escrever a observação.', true); return; }
            const txt = window.prompt(`Observação de ${decodeURIComponent(nomeEnc)} em ${prBr(iso)} (ex.: chegou 10h, atestado):`, atual.o || '');
            if (txt === null) return;
            presencaAplicar([[iso, chave, Object.assign({}, atual, { o: txt.trim().slice(0, 200), em: Date.now() })]], 'Observação');
            renderPresenca();
        }
        function presencaConfirmaLote(iso, n, alvo) {
            const d = prData(iso), dom = d.getDay() === 0, passado = iso < prHoje();
            const aviso = (dom ? '\n\nAtenção: é DOMINGO.' : '') + (passado ? `\n\nAtenção: é um dia PASSADO (${PR_SEMANA[d.getDay()]}, ${prBr(iso)}). Quem entrou depois dessa data também seria marcado.` : '');
            return confirm(`Marcar ${n} pessoa(s) ${alvo} como PRESENTE em ${PR_SEMANA[d.getDay()]}, ${prBr(iso)}?${aviso}`);
        }
        function presencaMarcarRestantes() {
            const iso = presencaDataSel || prHoje();
            if (iso > prHoje()) { showToast('Dia futuro: não dá para marcar presença.', true); return; }
            const faltam = presencaPessoasDia().filter(p => !presencaDe(iso, p.chave));
            if (!faltam.length) { showToast('Todo mundo já está marcado nesse dia.'); return; }
            if (!presencaConfirmaLote(iso, faltam.length, 'sem marcação')) return;
            presencaAplicar(faltam.map(p => [iso, p.chave, prNovo('P', null)]), `${faltam.length} presenças`);
            renderPresenca();
        }
        function presencaEquipeToda(idx) {
            const iso = presencaDataSel || prHoje();
            if (iso > prHoje()) { showToast('Dia futuro: não dá para marcar presença.', true); return; }
            const g = presencaEstrutura()[idx]; if (!g) return;
            const faltam = g.pessoas.filter(p => !presencaDe(iso, p.chave));
            if (!faltam.length) { showToast(`${g.equipe}: todo mundo já está marcado.`); return; }
            if ((iso < prHoje() || prData(iso).getDay() === 0) && !presencaConfirmaLote(iso, faltam.length, `da ${g.equipe} sem marcação`)) return;
            presencaAplicar(faltam.map(p => [iso, p.chave, prNovo('P', null)]), `${g.equipe}: ${faltam.length} presenças`);
            renderPresenca();
        }
        function presencaLimparDia() {
            const iso = presencaDataSel || prHoje(), marcados = Object.keys(presencas[iso] || {});
            if (!marcados.length) { showToast('Nada marcado nesse dia.'); return; }
            if (!confirm(`Apagar as ${marcados.length} marcação(ões) de ${prBr(iso)}? (Dá para desfazer logo em seguida.)`)) return;
            presencaAplicar(marcados.map(k => [iso, k, null]), `Limpeza de ${prBr(iso)}`);
            renderPresenca();
        }
        // Grade do mês: clicar na célula abre um menu (nada muda sem escolher).
        function presencaMenuCelula(ev, iso, chaveEnc, nomeEnc) {
            ev.stopPropagation();
            fecharPresencaMenu();
            const chave = decodeURIComponent(chaveEnc), atual = presencaDe(iso, chave), futuro = iso > prHoje();
            const el = document.createElement('div');
            el.id = 'presencaMenu'; el.className = 'pr-menu';
            el.innerHTML = `<div class="pr-menu-tit">${orgEsc(decodeURIComponent(nomeEnc))} · ${PR_SEMANA[prData(iso).getDay()]} ${prBr(iso)}</div>`
                + PRESENCA_ORDEM.map(s => `<button type="button" class="${PRESENCA_STATUS[s].cls}${atual && atual.s === s ? ' on' : ''}"${futuro && !PRESENCA_FUTURO_OK.includes(s) ? ' disabled title="Dia futuro"' : ''} onclick="presencaEscolherCelula('${iso}','${chaveEnc}','${s}')"><b>${PRESENCA_STATUS[s].curto}</b> ${PRESENCA_STATUS[s].rot}</button>`).join('')
                + (atual ? `<button type="button" class="pr-menu-limpar" onclick="presencaEscolherCelula('${iso}','${chaveEnc}','')"><i class="fa-solid fa-eraser"></i> Limpar${atual.o ? ' (apaga a observação)' : ''}</button>` : '')
                + (atual && atual.o ? `<div class="pr-menu-obs">${orgEsc(atual.o)}</div>` : '');
            document.body.appendChild(el);
            const r = ev.currentTarget.getBoundingClientRect(), w = 210;
            el.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
            const h = el.offsetHeight;
            el.style.top = (r.bottom + h + 8 > window.innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6) + 'px';
            // Fecha ao tocar fora (pointerdown funciona no iPhone), com Esc ou ao rolar.
            const fora = e => { if (!el.contains(e.target)) fecharPresencaMenu(); };
            const esc = e => { if (e.key === 'Escape') fecharPresencaMenu(); };
            presencaMenuLimpa = () => { document.removeEventListener('pointerdown', fora, true); document.removeEventListener('keydown', esc); window.removeEventListener('scroll', fecharPresencaMenu, true); presencaMenuLimpa = null; };
            setTimeout(() => { if (!document.getElementById('presencaMenu')) return; document.addEventListener('pointerdown', fora, true); document.addEventListener('keydown', esc); window.addEventListener('scroll', fecharPresencaMenu, true); }, 0);
        }
        let presencaMenuLimpa = null;
        function fecharPresencaMenu() { const m = document.getElementById('presencaMenu'); if (m) m.remove(); if (presencaMenuLimpa) presencaMenuLimpa(); }
        function presencaEscolherCelula(iso, chaveEnc, s) {
            fecharPresencaMenu();
            const chave = decodeURIComponent(chaveEnc), atual = presencaDe(iso, chave);
            if (s && !presencaPodeNoDia(iso, s)) return;
            if (!s && !atual) return;
            if (s && atual && atual.s === s) return;
            presencaAplicar([[iso, chave, s ? prNovo(s, atual) : null]], `${prBr(iso)}`);
            renderPresenca();
        }

        // ----- Pessoas e mês -----
        // Estrutura ativa (gerente primeiro, depois integrantes) — mesma ordem/cor do organograma.
        function presencaEstrutura() {
            if (typeof visaoEstrutura !== 'function') return [];
            return visaoEstrutura().map(g => ({
                equipe: g.equipe, cor: g.cor,
                pessoas: [g.manager].concat(g.brokers).map(n => ({ nome: n.name, chave: orgPersonKey(n.name), papel: n.role === 'Gerente' ? 'Gerente' : (n.role || 'Corretor'), id: n.id }))
            }));
        }
        function presencaPessoasDia() { return presencaEstrutura().flatMap(g => g.pessoas); }
        function presencaMesesLista() { return typeof visaoMesesOrdenados === 'function' ? visaoMesesOrdenados() : []; }
        // Mês comercial que contém uma data (cadastrado, senão a regra padrão do BI).
        function presencaMesDaData(iso) {
            const m = presencaMesesLista().find(x => iso >= x.inicio && iso <= x.fim);
            if (m) return m;
            if (typeof mesComercialDaData === 'function' && typeof janelaMesComercialPadrao === 'function') {
                const r = mesComercialDaData(prData(iso)), j = janelaMesComercialPadrao(r.idx, r.ano);
                return { nome: getMesName(r.idx + 1), ano: r.ano, inicio: j.inicio, fim: j.fim };
            }
            return null;
        }
        // Mês comercial em exibição: no modo Mês o escolhido; senão o que contém o dia selecionado.
        function presencaMesComercial() {
            if (presencaModo === 'mes' && presencaMesSel) {
                const m = presencaMesesLista().find(x => `${x.nome}/${x.ano}` === presencaMesSel);
                if (m) return m;
            }
            return presencaMesDaData(presencaDataSel || prHoje());
        }
        // Resumo de uma pessoa num intervalo — grade, ficha do organograma, crachás e destaques.
        function presencaResumo(chave, ini, fim) {
            const r = { P: 0, A: 0, F: 0, J: 0, L: 0, marcados: 0, seqF: 0 };
            let seq = 0;
            Object.keys(presencas).filter(d => d >= ini && d <= fim).sort().forEach(d => {
                const v = presencas[d] && presencas[d][chave];
                if (!v || r[v.s] === undefined) return;
                r[v.s]++; r.marcados++;
                // Faltas seguidas: folga/justificada no meio não quebram a sequência; presença quebra.
                if (v.s === 'F') { seq++; if (seq > r.seqF) r.seqF = seq; } else if (v.s === 'P' || v.s === 'A') seq = 0;
            });
            const base = r.P + r.A + r.F;
            r.pct = base ? Math.round((r.P + r.A) / base * 100) : null;
            r.pont = r.P + r.A ? Math.round(r.P / (r.P + r.A) * 100) : null;
            return r;
        }
        // Ficha do organograma: sempre o mês comercial de HOJE (não depende do que está aberto na aba).
        function presencaResumoNoMes(nome) {
            const mes = presencaMesDaData(prHoje()); if (!mes) return null;
            presencaGarantirEscuta();
            return Object.assign({ mes }, presencaResumo(orgPersonKey(nome), mes.inicio, mes.fim));
        }
        const prCorPct = p => p === null || p === undefined ? 'text-slate-500' : p >= 95 ? 'text-emerald-300' : p >= 85 ? 'text-amber-300' : 'text-rose-300';
        const prPctTxt = p => p === null || p === undefined ? '—' : p + '%';

        // ----- Navegação -----
        function setPresencaModo(m) { presencaModo = m; if (m === 'dia') presencaMesSel = null; fecharPresencaMenu(); presencaGarantirEscuta(); renderPresenca(); }
        function setPresencaData(iso) { if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return; presencaDataSel = iso; presencaMesSel = null; presencaGarantirEscuta(); renderPresenca(); }
        function presencaMoverDia(n) { setPresencaData(prSomaDias(presencaDataSel || prHoje(), n)); }
        function setPresencaMes(v) { presencaMesSel = v || null; presencaGarantirEscuta(); renderPresenca(); }
        function presencaIrParaDia(iso) { presencaModo = 'dia'; setPresencaData(iso); }

        // ----- Render -----
        function renderPresenca() {
            const root = document.getElementById('presencaRoot');
            if (!root) return;
            fecharPresencaMenu();
            if (!isDiretor) { root.innerHTML = '<div class="pr-vazio"><i class="fa-solid fa-lock"></i>Entre como diretor para ver e marcar a presença.</div>'; return; }
            if (!presencaDataSel) presencaDataSel = prHoje();
            presencaGarantirEscuta();
            const estrutura = presencaEstrutura();
            const desfazer = presencaDesfazer && Date.now() - presencaDesfazer.em < 120000
                ? `<div class="pr-desfazer"><span><i class="fa-solid fa-rotate-left"></i> Última ação: ${orgEsc(presencaDesfazer.rot)}</span><button onclick="presencaDesfazerUltima()">Desfazer</button></div>` : '';
            const pend = Object.keys(presencaPend).length;
            const topo = `<div class="pr-topo">
                <div><h2 class="text-lg font-extrabold text-white flex items-center gap-2"><i class="fa-solid fa-id-badge text-teal-300"></i> Presença</h2>
                <p class="text-xs text-slate-500">Toque na foto = presente. Use os botões para atraso, falta, justificada ou folga. % = (presente + atraso) ÷ (presente + atraso + falta).</p></div>
                <div class="pr-abas"><button class="${presencaModo === 'dia' ? 'on' : ''}" onclick="setPresencaModo('dia')"><i class="fa-solid fa-calendar-day"></i> Dia</button><button class="${presencaModo === 'mes' ? 'on' : ''}" onclick="setPresencaModo('mes')"><i class="fa-solid fa-table-cells"></i> Mês</button></div>
            </div>${presencaErroNuvem ? `<div class="pr-aviso"><i class="fa-solid fa-triangle-exclamation"></i> ${orgEsc(presencaErroNuvem)}${pend ? ` (${pend} pendente${pend > 1 ? 's' : ''})` : ''}</div>` : ''}${desfazer}`;
            if (!estrutura.length) { root.innerHTML = topo + '<div class="pr-vazio"><i class="fa-solid fa-sitemap"></i>Nenhuma equipe ativa no organograma.</div>'; return; }
            root.innerHTML = topo + (presencaModo === 'mes' ? renderPresencaMes(estrutura) : renderPresencaDia(estrutura));
        }

        function renderPresencaDia(estrutura) {
            const iso = presencaDataSel, d = prData(iso), hoje = prHoje(), futuro = iso > hoje;
            const mes = presencaMesDaData(iso);
            const pessoas = estrutura.flatMap(g => g.pessoas);
            const cont = { P: 0, A: 0, F: 0, J: 0, L: 0, nada: 0 };
            pessoas.forEach(p => { const v = presencaDe(iso, p.chave); if (v && cont[v.s] !== undefined) cont[v.s]++; else cont.nada++; });
            const base = cont.P + cont.A + cont.F, pct = base ? Math.round((cont.P + cont.A) / base * 100) : null;
            const kpi = (rot, val, cls) => `<div class="pr-kpi ${cls}"><b>${val}</b><span>${rot}</span></div>`;
            const dataTxt = `${PR_SEMANA[d.getDay()]}, ${prBr(iso)}`;
            const cracha = (p, cor) => {
                const v = presencaDe(iso, p.chave), st = v ? PRESENCA_STATUS[v.s] : null;
                const ce = prArg(p.chave), ne = prArg(p.nome);
                const res = mes ? presencaResumo(p.chave, mes.inicio, mes.fim) : null;
                return `<div class="pr-cracha ${st ? st.cls : 'pr-nada'}" style="--team-color:${orgEsc(cor)}">
                    <div class="pr-cracha-topo"><button type="button" class="pr-cracha-foto" onclick="presencaToqueCracha('${ce}')" title="${st ? orgEsc(st.rot) : 'Toque para marcar PRESENTE'}" aria-label="Marcar ${orgEsc(p.nome)} presente">${corretorAvatarInner(p.nome, 'h-11 w-11', 'text-[10px]')}</button>
                        <span class="min-w-0 flex-1"><span class="pr-cracha-nome">${orgEsc(p.nome)}</span><span class="pr-cracha-papel">${orgEsc(p.papel)}${res && res.pct !== null ? ` · <b class="${prCorPct(res.pct)}" title="Presença no mês comercial ${orgEsc(mes.nome)}">${res.pct}% no mês</b>` : ''}${res && res.seqF >= 2 ? ` · <b class="text-rose-300">${res.seqF} faltas seguidas</b>` : ''}</span></span>
                        <span class="pr-selo">${st ? `<i class="fa-solid ${st.ico}"></i> ${st.rot}` : 'Sem marcação'}</span></div>
                    <div class="pr-botoes">${PRESENCA_ORDEM.map(s => { const off = futuro && !PRESENCA_FUTURO_OK.includes(s);
                        return `<button type="button" class="${PRESENCA_STATUS[s].cls}${v && v.s === s ? ' on' : ''}"${off ? ' disabled' : ''} onclick="presencaMarcar('${ce}','${s}')" title="${PRESENCA_STATUS[s].rot}${v && v.s === s ? ' (clique de novo para desmarcar)' : ''}${off ? ' — dia futuro' : ''}" aria-label="${PRESENCA_STATUS[s].rot}"><i class="fa-solid ${PRESENCA_STATUS[s].ico}"></i><span>${PRESENCA_STATUS[s].bt}</span><em>${PRESENCA_STATUS[s].curto}</em></button>`; }).join('')}
                        <button type="button" class="pr-obs-btn${v && v.o ? ' tem' : ''}" onclick="presencaObs('${ce}','${ne}')" title="${v && v.o ? orgEsc(v.o) : 'Escrever observação'}" aria-label="Observação"><i class="fa-solid fa-pen"></i></button></div>
                    ${v && v.o ? `<div class="pr-obs">${orgEsc(v.o)}</div>` : ''}
                </div>`;
            };
            const grupos = estrutura.map((g, i) => {
                const pres = g.pessoas.filter(p => { const v = presencaDe(iso, p.chave); return v && (v.s === 'P' || v.s === 'A'); }).length;
                const semMarca = g.pessoas.filter(p => !presencaDe(iso, p.chave)).length;
                return `<section class="pr-equipe" style="--team-color:${orgEsc(g.cor)}"><header><span class="pr-equipe-nome"><i class="fa-solid fa-people-group"></i> ${orgEsc(g.equipe)}</span><span class="pr-equipe-cont">${pres}/${g.pessoas.length} presentes${semMarca && !futuro ? ` <button type="button" class="pr-equipe-todos" onclick="presencaEquipeToda(${i})" title="Marcar os ${semMarca} sem marcação desta equipe como presentes"><i class="fa-solid fa-check-double"></i> Todos</button>` : ''}</span></header>
                    <div class="pr-crachas">${g.pessoas.map(p => cracha(p, g.cor)).join('')}</div></section>`;
            }).join('');
            return `<div class="pr-barra">
                    <div class="pr-data"><button onclick="presencaMoverDia(-1)" title="Dia anterior" aria-label="Dia anterior"><i class="fa-solid fa-chevron-left"></i></button>
                        <input type="date" value="${iso}" onchange="setPresencaData(this.value)" aria-label="Data">
                        <button onclick="presencaMoverDia(1)" title="Próximo dia" aria-label="Próximo dia"><i class="fa-solid fa-chevron-right"></i></button>
                        <span class="pr-data-txt">${dataTxt}</span>${iso !== hoje ? `<button class="pr-hoje" onclick="setPresencaData('${hoje}')">Hoje</button>` : '<span class="pr-hoje-tag">Hoje</span>'}${futuro ? '<span class="pr-futuro-tag">Futuro: só folga/justificada</span>' : ''}${d.getDay() === 0 ? '<span class="pr-futuro-tag">Domingo</span>' : ''}</div>
                    <div class="pr-acoes">${futuro ? '' : '<button onclick="presencaMarcarRestantes()"><i class="fa-solid fa-check-double"></i> Restantes = presente</button>'}<button class="pr-perigo" onclick="presencaLimparDia()"><i class="fa-solid fa-eraser"></i> Limpar dia</button></div>
                </div>
                <div class="pr-kpis">${kpi('Presentes', cont.P, 'pr-p')}${kpi('Atrasos', cont.A, 'pr-a')}${kpi('Faltas', cont.F, 'pr-f')}${kpi('Justificadas', cont.J, 'pr-j')}${kpi('Folga', cont.L, 'pr-l')}${kpi('Sem marcação', cont.nada, 'pr-nada')}
                    <div class="pr-kpi pr-kpi-pct"><b class="${prCorPct(pct)}">${prPctTxt(pct)}</b><span>Presença do dia</span></div></div>
                <div class="pr-grupos">${grupos}</div>`;
        }

        function renderPresencaMes(estrutura) {
            const mes = presencaMesComercial();
            if (!mes) return '<div class="pr-vazio">Cadastre os meses comerciais para ver o mês.</div>';
            const lista = presencaMesesLista(), chaveMes = `${mes.nome}/${mes.ano}`;
            const hoje = prHoje();
            const dias = prDiasEntre(mes.inicio, mes.fim);
            const diaTemMarca = d => !!(presencas[d] && Object.keys(presencas[d]).length);
            // Pessoas ativas + quem saiu do organograma mas tem marcação no mês (histórico não some).
            const ativos = new Set(estrutura.flatMap(g => g.pessoas.map(p => p.chave)));
            const extras = new Map();
            dias.forEach(d => Object.keys(presencas[d] || {}).forEach(k => { if (!ativos.has(k) && !extras.has(k)) {
                const n = (typeof organograma !== 'undefined' ? organograma : []).find(x => orgPersonKey(x.name) === k);
                extras.set(k, { nome: n ? n.name : k, chave: k, papel: 'Fora da estrutura ativa' });
            } }));
            const grupos = estrutura.concat(extras.size ? [{ equipe: 'Fora da estrutura ativa', cor: '#64748b', pessoas: [...extras.values()] }] : []);
            const cab = dias.map(d => { const dt = prData(d), fds = dt.getDay() === 0 || dt.getDay() === 6;
                return `<th class="${fds ? 'fds' : ''}${d === hoje ? ' hoje' : ''}${diaTemMarca(d) ? '' : ' vazio'}${d > hoje ? ' futuro' : ''}" title="${PR_SEMANA[dt.getDay()]} ${prBr(d)} — clique para abrir o dia"><button onclick="presencaIrParaDia('${d}')">${dt.getDate()}<small>${PR_SEMANA[dt.getDay()].slice(0, 1)}</small></button></th>`; }).join('');
            const linhas = [], ranking = [], totEq = [];
            grupos.forEach(g => {
                const acc = { P: 0, A: 0, F: 0, J: 0, L: 0 };
                linhas.push(`<tr class="pr-mes-eq" style="--team-color:${orgEsc(g.cor)}"><td class="pr-mes-nome" colspan="${dias.length + 7}"><i class="fa-solid fa-people-group"></i> ${orgEsc(g.equipe)}</td></tr>`);
                g.pessoas.forEach(p => {
                    const r = presencaResumo(p.chave, mes.inicio, mes.fim);
                    PRESENCA_ORDEM.forEach(s => { acc[s] += r[s]; });
                    if (r.marcados) ranking.push({ nome: p.nome, equipe: g.equipe, r });
                    const ce = prArg(p.chave), ne = prArg(p.nome);
                    const cel = dias.map(d => { const v = presencaDe(d, p.chave), st = v ? PRESENCA_STATUS[v.s] : null;
                        return `<td class="pr-cel ${st ? st.cls : ''}${d > hoje ? ' futuro' : ''}" title="${orgEsc(p.nome)} · ${prBr(d)}: ${st ? st.rot : 'sem marcação'}${v && v.o ? ' — ' + orgEsc(v.o) : ''}" onclick="presencaMenuCelula(event,'${d}','${ce}','${ne}')">${st ? st.curto : ''}${v && v.o ? '<i class="pr-cel-obs"></i>' : ''}</td>`; }).join('');
                    linhas.push(`<tr style="--team-color:${orgEsc(g.cor)}"><td class="pr-mes-nome"><span class="pr-mes-pessoa">${corretorAvatarInner(p.nome, 'h-6 w-6', 'text-[8px]')}<span>${orgEsc(p.nome)}<small>${orgEsc(p.papel)}</small></span></span></td>${cel}
                        <td class="pr-tot pr-p">${r.P}</td><td class="pr-tot pr-a">${r.A}</td><td class="pr-tot pr-f">${r.F}</td><td class="pr-tot pr-j">${r.J}</td><td class="pr-tot pr-pct ${prCorPct(r.pct)}">${prPctTxt(r.pct)}</td><td class="pr-tot pr-pont" title="Pontualidade: presente ÷ (presente + atraso)">${prPctTxt(r.pont)}</td></tr>`);
                });
                const base = acc.P + acc.A + acc.F;
                totEq.push({ equipe: g.equipe, cor: g.cor, pct: base ? Math.round((acc.P + acc.A) / base * 100) : null, F: acc.F, A: acc.A });
            });
            const geral = ranking.reduce((a, x) => { a.P += x.r.P; a.A += x.r.A; a.F += x.r.F; a.J += x.r.J; return a; }, { P: 0, A: 0, F: 0, J: 0 });
            const baseG = geral.P + geral.A + geral.F, pctG = baseG ? Math.round((geral.P + geral.A) / baseG * 100) : null;
            const pontG = geral.P + geral.A ? Math.round(geral.P / (geral.P + geral.A) * 100) : null;
            const diasMarcados = dias.filter(diaTemMarca).length;
            // Cobertura: dias de seg a sáb, até hoje, em que ninguém foi marcado (esquecimento).
            // Conta a partir do primeiro dia em que a presença começou a ser usada (não pune o início).
            const inicioUso = Object.keys(presencas).filter(d => presencas[d] && Object.keys(presencas[d]).length).sort()[0] || hoje;
            const diasSemMarca = dias.filter(d => d >= inicioUso && d <= hoje && prData(d).getDay() !== 0 && !diaTemMarca(d));
            const atencao = ranking.filter(x => x.r.seqF >= 2 || x.r.F >= 2 || x.r.A >= 3 || x.r.J >= 3 || (x.r.pct !== null && x.r.pct < 85 && x.r.P + x.r.A + x.r.F >= 5))
                .sort((a, b) => b.r.seqF - a.r.seqF || b.r.F - a.r.F || b.r.A - a.r.A || b.r.J - a.r.J);
            const nomesAtencao = new Set(atencao.map(x => x.nome));
            const assiduos = ranking.filter(x => x.r.pct === 100 && x.r.A === 0 && x.r.P >= 3 && !nomesAtencao.has(x.nome)).sort((a, b) => b.r.P - a.r.P);
            const motivo = x => [x.r.seqF >= 2 && `${x.r.seqF} faltas seguidas`, x.r.F && `${x.r.F} falta${x.r.F > 1 ? 's' : ''}`, x.r.A && `${x.r.A} atraso${x.r.A > 1 ? 's' : ''}`, x.r.J >= 3 && `${x.r.J} justificadas`, x.r.pct !== null && `${x.r.pct}%`].filter(Boolean).join(' · ');
            const pill = (x, txt) => `<span class="pr-pill">${corretorAvatarInner(x.nome, 'h-5 w-5', 'text-[7px]')}<b>${orgEsc(x.nome)}</b><em>${txt}</em></span>`;
            return `<div class="pr-barra">
                    <div class="pr-data"><select onchange="setPresencaMes(this.value)" aria-label="Mês comercial">${lista.some(m => `${m.nome}/${m.ano}` === chaveMes) ? '' : `<option selected>${orgEsc(chaveMes)}</option>`}${lista.map(m => `<option value="${orgEsc(m.nome)}/${m.ano}"${`${m.nome}/${m.ano}` === chaveMes ? ' selected' : ''}>${orgEsc(m.nome)}/${m.ano}</option>`).join('')}</select>
                        <span class="pr-data-txt">${prBr(mes.inicio)} a ${prBr(mes.fim)} · ${diasMarcados} dia(s) com marcação</span></div>
                    <div class="pr-legenda">${PRESENCA_ORDEM.map(s => `<span class="${PRESENCA_STATUS[s].cls}"><b>${PRESENCA_STATUS[s].curto}</b> ${PRESENCA_STATUS[s].rot}</span>`).join('')}<span class="text-slate-500">Clique na célula para escolher · no número do dia para abrir o dia</span></div>
                </div>
                <div class="pr-kpis">
                    <div class="pr-kpi pr-kpi-pct"><b class="${prCorPct(pctG)}">${prPctTxt(pctG)}</b><span>Presença da regional</span></div>
                    <div class="pr-kpi pr-a"><b>${prPctTxt(pontG)}</b><span>Pontualidade</span></div>
                    <div class="pr-kpi ${diasSemMarca.length ? 'pr-f' : 'pr-p'}" title="${diasSemMarca.length ? 'Seg a sáb sem nenhuma marcação: ' + diasSemMarca.map(prBr).join(', ') : 'Todos os dias de seg a sáb até hoje têm marcação'}"><b>${diasSemMarca.length}</b><span>Dias sem marcar (seg–sáb)</span></div>
                    ${totEq.map(t => `<div class="pr-kpi pr-kpi-eq" style="--team-color:${orgEsc(t.cor)}"><b class="${prCorPct(t.pct)}">${prPctTxt(t.pct)}</b><span>${orgEsc(t.equipe)}${t.F || t.A ? ` · ${t.F}F ${t.A}A` : ''}</span></div>`).join('')}
                </div>
                <div class="pr-destaques">
                    <div class="pr-destaque pr-destaque-f"><h4><i class="fa-solid fa-triangle-exclamation"></i> Atenção</h4><p class="pr-destaque-regra">2+ faltas seguidas, 2+ faltas, 3+ atrasos, 3+ justificadas ou abaixo de 85% (com 5+ dias)</p><div>${atencao.length ? atencao.map(x => pill(x, motivo(x))).join('') : '<span class="text-slate-500 text-[11px]">Ninguém nessa situação.</span>'}</div></div>
                    <div class="pr-destaque pr-destaque-p"><h4><i class="fa-solid fa-medal"></i> 100% presente e pontual</h4><p class="pr-destaque-regra">Sem falta e sem atraso, com 3+ presenças no mês</p><div>${assiduos.length ? assiduos.map(x => pill(x, `${x.r.P} presenças`)).join('') : '<span class="text-slate-500 text-[11px]">Ainda sem dados suficientes.</span>'}</div></div>
                </div>
                <div class="pr-mes-wrap"><table class="pr-mes"><thead><tr><th class="pr-mes-nome">Pessoa</th>${cab}<th class="pr-tot pr-p" title="Presente">P</th><th class="pr-tot pr-a" title="Atraso">A</th><th class="pr-tot pr-f" title="Falta">F</th><th class="pr-tot pr-j" title="Justificada">J</th><th class="pr-tot" title="Presença">%</th><th class="pr-tot" title="Pontualidade">Pont.</th></tr></thead><tbody>${linhas.join('')}</tbody></table></div>
                <p class="text-[10px] text-slate-500">A equipe mostrada é a atual do organograma. Quem saiu da estrutura e tem marcação no mês aparece em "Fora da estrutura ativa".</p>`;
        }
