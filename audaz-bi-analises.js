// ====== ACOMPANHAMENTO DE ANÁLISES (29/12/2026) ======
        // Painel organizado das análises do mês comercial de referência (mesma régua do funil):
        // contadores por situação (quantas estão EM ANÁLISE agora, pendentes, aprovado pendente,
        // aprovadas, reprovadas), lista do mais recente pro mais antigo, cada cliente num cartão com
        // CCA, FID, status do Salesforce, observação COMPLETA do banco (só diretor), link direto pra
        // OP no Salesforce e o seletor de status (diretor). Não calcula nada novo: lê o dataset já
        // juntado (planilha + Salesforce + status alterados no BI).

        let anFiltroGrupo = '', anFiltroCorretor = '', anBusca = '';

        const AN_GRUPOS = {
            em_analise: { rot: 'Em análise', cor: 'sky', icone: 'fa-hourglass-half' },
            pendente: { rot: 'Pendências', cor: 'amber', icone: 'fa-triangle-exclamation' },
            aprovado_pendente: { rot: 'Aprovado pendente', cor: 'lime', icone: 'fa-circle-half-stroke' },
            aprovado: { rot: 'Aprovados', cor: 'emerald', icone: 'fa-circle-check' },
            reprovado: { rot: 'Reprovados', cor: 'rose', icone: 'fa-circle-xmark' },
            outros: { rot: 'Outros', cor: 'slate', icone: 'fa-circle' }
        };

        // Situação de cada análise (Pendências = Pendente, BACEN, Restrição, Tratativa). Ordem: status marcado no BI > situação da planilha; "em análise"
        // também quando o Salesforce ainda não deu resultado (Status Análise Banco vazio).
        function anGrupo(r) {
            const sit = stripDiacritics(String(r['Situação - Analise'] || '')).toLowerCase().trim();
            if (/^aprovado\s+pendente/.test(sit)) return 'aprovado_pendente';
            if (isAprovado(r['Situação - Analise'])) return 'aprovado';
            if (/reprov|recus|negad/.test(sit)) return 'reprovado';
            const sfSemResultado = r._analiseSf && !String(r._analiseSf.Status || '').trim();
            if (/em analise/.test(sit) || (!r._analiseManual && sfSemResultado)) return 'em_analise';
            if (/pendente|pendencia|tratativa|bacen|restri|condicion|stand/.test(sit)) return 'pendente';
            if (!sit) return 'em_analise';
            return 'outros';
        }

        function anLinhasDoMes() {
            const ref = typeof currentRefDate !== 'undefined' && currentRefDate ? currentRefDate : new Date();
            return (filteredDataset || []).filter(r => metricMatchesRef(r, 'Mês Cadastro', 'Data Cadastro', ref));
        }

        // Busca do Salesforce pela OP: cai na página de resultados com a oportunidade no topo.
        function anLinkOp(op) {
            if (!op) return '';
            const cfg = { componentDef: 'forceSearch:search', attributes: { term: op, scopeMap: { type: 'TOP_RESULTS' }, context: { disableSpellCorrection: false, SEARCH_ACTIVITY: { term: op } } }, state: {} };
            return 'https://direcional.lightning.force.com/one/one.app#' + btoa(JSON.stringify(cfg));
        }

        function abrirAcompanhamentoAnalises(grupo) {
            fecharAcompanhamentoAnalises();
            anFiltroGrupo = grupo || ''; anFiltroCorretor = ''; anBusca = '';
            const m = document.createElement('div');
            m.id = 'analisesModal';
            m.className = 'fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center z-50 p-3 md:p-4';
            m.onclick = e => { if (e.target === m) fecharAcompanhamentoAnalises(); };
            m.innerHTML = `<div class="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl w-full max-w-5xl max-h-[94vh] flex flex-col">
                <div class="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-800">
                    <div><h3 class="text-base font-black text-white"><i class="fa-solid fa-file-signature text-sky-400 mr-2"></i>Acompanhamento de análises</h3>
                    <p id="anSub" class="text-[11px] text-slate-400"></p></div>
                    <button onclick="fecharAcompanhamentoAnalises()" class="text-slate-400 hover:text-white text-lg px-2"><i class="fa-solid fa-xmark"></i></button>
                </div>
                <div id="anTopo" class="px-5 pt-4"></div>
                <div id="anLista" class="px-5 pb-5 pt-2 overflow-y-auto"></div>
            </div>`;
            document.body.appendChild(m);
            anRender();
        }
        function fecharAcompanhamentoAnalises() { const m = document.getElementById('analisesModal'); if (m) m.remove(); }

        function anFiltrar(campo, valor) {
            if (campo === 'grupo') anFiltroGrupo = anFiltroGrupo === valor ? '' : valor;
            if (campo === 'corretor') anFiltroCorretor = valor;
            if (campo === 'busca') anBusca = valor;
            anRender(campo === 'busca');
        }

        function anRender(soLista) {
            const topo = document.getElementById('anTopo'), lista = document.getElementById('anLista');
            if (!topo || !lista) return;
            const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, ch => '&#' + ch.charCodeAt(0) + ';');
            const diretor = typeof isDiretor !== 'undefined' && isDiretor;
            const todas = anLinhasDoMes();
            const ref = typeof currentRefDate !== 'undefined' && currentRefDate ? currentRefDate : new Date();
            const cont = { total: todas.length };
            Object.keys(AN_GRUPOS).forEach(g => { cont[g] = 0; });
            todas.forEach(r => { cont[anGrupo(r)]++; });
            const sub = document.getElementById('anSub');
            if (sub) sub.textContent = `${getMesName(ref.getMonth() + 1)}/${ref.getFullYear()} · ${todas.length} análises · mais recentes primeiro · planilha + Salesforce`;

            if (!soLista) {
                const chip = (g, valor) => {
                    const G = AN_GRUPOS[g], ativo = anFiltroGrupo === g;
                    return `<button onclick="anFiltrar('grupo','${g}')" class="text-left rounded-xl border px-3 py-2 transition ${ativo ? `border-${G.cor}-400 bg-${G.cor}-500/20` : `border-${G.cor}-500/25 bg-${G.cor}-500/5 hover:bg-${G.cor}-500/10`}">
                        <div class="text-[10px] font-bold uppercase tracking-wider text-${G.cor}-300"><i class="fa-solid ${G.icone} mr-1"></i>${G.rot}</div>
                        <div class="text-xl font-black text-white leading-tight">${valor}</div></button>`;
                };
                const corretores = [...new Set(todas.map(r => r.Corretor).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
                topo.innerHTML = `
                    <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 mb-3">
                        <button onclick="anFiltrar('grupo','')" class="text-left rounded-xl border px-3 py-2 ${!anFiltroGrupo ? 'border-slate-400 bg-slate-700/40' : 'border-slate-700 bg-slate-950/40 hover:bg-slate-800'}">
                            <div class="text-[10px] font-bold uppercase tracking-wider text-slate-300"><i class="fa-solid fa-layer-group mr-1"></i>Total</div>
                            <div class="text-xl font-black text-white leading-tight">${cont.total}</div></button>
                        ${chip('em_analise', cont.em_analise)}${chip('pendente', cont.pendente)}${chip('aprovado_pendente', cont.aprovado_pendente)}${chip('aprovado', cont.aprovado)}${chip('reprovado', cont.reprovado)}
                    </div>
                    <div class="flex flex-wrap gap-2 mb-2">
                        <input id="anBuscaInput" type="search" value="${esc(anBusca)}" oninput="anFiltrar('busca', this.value)" placeholder="Buscar cliente, corretor, CCA, FID, OP, empreendimento…" class="flex-1 min-w-[200px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-[12px] text-slate-200">
                        <select onchange="anFiltrar('corretor', this.value)" class="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-[12px] text-slate-200">
                            <option value="">Todos os corretores</option>${corretores.map(c => `<option value="${esc(c)}"${c === anFiltroCorretor ? ' selected' : ''}>${esc(c)}</option>`).join('')}
                        </select>
                    </div>`;
            }

            const q = stripDiacritics(anBusca).toLowerCase().trim();
            const dt = v => { const d = parseDate(v); return d ? d.getTime() : 0; };
            const linhas = todas.filter(r => (!anFiltroGrupo || anGrupo(r) === anFiltroGrupo) && (!anFiltroCorretor || r.Corretor === anFiltroCorretor)
                && (!q || stripDiacritics([r.Cliente, r.Corretor, r.Equipe, r.Empreendimento, r.ID, diretor && notaAnalise(r) ? notaAnalise(r).txt : '', r._analiseSf && r._analiseSf.Correspondente, r._analiseSf && r._analiseSf.FID, r._analiseSf && r._analiseSf.Oportunidade].join(' ')).toLowerCase().includes(q)))
                .sort((a, b) => (dt(b['Data Cadastro']) - dt(a['Data Cadastro'])) || String(a.Cliente || '').localeCompare(String(b.Cliente || ''), 'pt-BR'));

            // Excluídas pelo diretor (todas, não só do mês) — com botão Restaurar.
            const excl = diretor && typeof analisesExcluidasLinhas !== 'undefined' ? analisesExcluidasLinhas.filter(r => r._chaveAnalise) : [];
            const exclHtml = excl.length ? `<details class="mt-4 rounded-xl border border-rose-500/20 bg-rose-500/5 p-3"${anExclAberto ? ' open' : ''} ontoggle="anExclAberto=this.open">
                    <summary class="cursor-pointer text-[11px] font-black uppercase tracking-wider text-rose-300"><i class="fa-solid fa-trash-can mr-1"></i>Excluídas do BI (${excl.length})</summary>
                    <div class="mt-2 flex flex-col gap-1.5">${excl.map(r => `<div class="flex items-center justify-between gap-2 rounded-lg bg-slate-950/50 border border-slate-800 px-2.5 py-1.5">
                        <div class="min-w-0 text-[12px]"><span class="font-bold text-slate-200">${esc(String(r.Cliente || '-').trim())}</span> <span class="text-slate-500">· ${esc(r.Corretor || '-')} · ${esc(r['Data Cadastro'] || '')}</span></div>
                        <button onclick="anRestaurar('${encodeURIComponent(r._chaveAnalise)}')" class="shrink-0 text-[11px] font-bold rounded-lg px-2.5 py-1 bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25"><i class="fa-solid fa-rotate-left mr-1"></i>Restaurar</button>
                    </div>`).join('')}</div></details>` : '';
            if (!linhas.length) { lista.innerHTML = '<p class="text-center text-sm text-slate-500 py-10">Nenhuma análise com esses filtros.</p>' + exclHtml; return; }
            let diaAnterior = null;
            lista.innerHTML = linhas.map(r => {
                const g = anGrupo(r), G = AN_GRUPOS[g], a = r._analiseSf;
                const obs = diretor && typeof obsAnalise === 'function' ? obsAnalise(r) : '';
                const op = a && a.Oportunidade;
                const dia = r['Data Cadastro'] || '';
                const cabDia = dia !== diaAnterior ? `<div class="sticky top-0 z-[1] bg-slate-900/95 backdrop-blur pt-3 pb-1 text-[11px] font-black uppercase tracking-wider text-slate-400 border-b border-slate-800 mb-2"><i class="fa-regular fa-calendar mr-1"></i>Análise em ${esc(dia || 'sem data')}</div>` : '';
                diaAnterior = dia;
                const info = (rot, val, cls) => val ? `<div><span class="text-slate-500">${rot}:</span> <span class="${cls || 'text-slate-200'}">${esc(val)}</span></div>` : '';
                const manual = r._analiseManual ? `<span class="text-[10px] text-amber-300/90"><i class="fa-solid fa-pen mr-1"></i>Alterado no BI${r._situacaoAntesManual ? ` (era ${esc(r._situacaoAntesManual)})` : ''}</span>` : '';
                const editor = diretor && r._chaveAnalise ? `<select onchange="anAlterarStatus('${encodeURIComponent(r._chaveAnalise)}', this.value)" title="Alterar o status desta análise" class="bg-slate-950 border border-slate-600 rounded-lg px-2 py-1 text-[11px] text-slate-100">
                        ${[['', 'Automático'], ...STATUS_ANALISE_MANUAL.map(x => [x, x])].map(([v, t]) => `<option value="${esc(v)}"${(r._analiseManual ? r._analiseManual.st : '') === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}
                    </select>` : '';
                return cabDia + `<div class="rounded-xl border border-slate-800 bg-slate-950/50 p-3 mb-2 hover:border-slate-700 transition">
                    <div class="flex flex-wrap items-start justify-between gap-2">
                        <div class="min-w-0">
                            <div class="flex flex-wrap items-center gap-2">
                                <span class="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wide rounded-full border px-2 py-0.5 text-${G.cor}-300 border-${G.cor}-500/40 bg-${G.cor}-500/10"><i class="fa-solid ${G.icone}"></i>${esc(r['Situação - Analise'] || G.rot)}</span>
                                <span class="text-[14px] font-black text-white">${esc(String(r.Cliente || '-').trim())}</span>
                            </div>
                            <div class="text-[11px] text-slate-400 mt-0.5">${esc(r.Corretor || '-')}${r.Equipe ? ` · <span class="uppercase">${esc(r.Equipe)}</span>` : ''}${r.Empreendimento ? ` · ${esc(r.Empreendimento)}` : ''}</div>
                        </div>
                        <div class="flex flex-wrap items-center gap-2">
                            ${op ? `<a href="${anLinkOp(op)}" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 text-[11px] font-bold rounded-lg px-2.5 py-1 bg-sky-500/15 text-sky-300 border border-sky-500/30 hover:bg-sky-500/25"><i class="fa-solid fa-arrow-up-right-from-square"></i>Abrir ${esc(op)}</a>` : ''}
                            ${editor}
                            ${diretor && r._chaveAnalise ? `<button onclick="anExcluir('${encodeURIComponent(r._chaveAnalise)}', ${esc(JSON.stringify(String(r.Cliente || '').trim()))})" title="Excluir do BI (só diretor; dá pra restaurar)" class="h-7 w-7 rounded-lg border border-rose-500/30 text-rose-400 hover:bg-rose-500/15 hover:text-rose-300 transition"><i class="fa-solid fa-trash-can text-[11px]"></i></button>` : ''}
                        </div>
                    </div>
                    <div class="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-0.5 text-[11px]">
                        ${info('Análise', r['Data Cadastro'])}
                        ${info('Aprovação', isAprovado(r['Situação - Analise']) ? r['Data Aprovação'] : '', 'text-emerald-300')}
                        ${a ? info('Salesforce', a.Status || 'Em análise (sem resultado)', ehAnaliseSfAprovada(a.Status) ? 'text-emerald-300' : (ehAnaliseSfReprovada(a.Status) ? 'text-rose-300' : 'text-sky-300')) : info('Origem', 'Só na planilha', 'text-slate-400')}
                        ${a ? info('CCA', a.Correspondente) : ''}
                        ${a ? info('FID', a.FID) : ''}
                        ${a && a['Valor estimado'] ? info('Valor estimado', formatCurrency(a['Valor estimado'])) : ''}
                    </div>
                    ${manual ? `<div class="mt-1">${manual}</div>` : ''}
                    ${!r._analiseManual && r._manualDescartado ? `<div class="mt-1 text-[10px] text-sky-300"><i class="fa-solid fa-rotate mr-1"></i>Atualizado pelo Salesforce (você tinha marcado "${esc(r._manualDescartado)}")</div>` : ''}
                    ${diretor && r._chaveAnalise ? anNotaHtml(r, esc) : ''}
                    ${obs ? `<div class="mt-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2"><div class="text-[10px] font-black uppercase tracking-wider text-amber-300/90 mb-1"><i class="fa-solid fa-comment-dots mr-1"></i>Observação do banco</div><div class="text-[12px] text-slate-200 leading-relaxed whitespace-pre-wrap break-words">${esc(obs)}</div></div>`
                        : (a && diretor ? '<div class="mt-2 text-[10px] text-slate-600"><i class="fa-regular fa-comment mr-1"></i>Sem observação do banco.</div>' : '')}
                </div>`;
            }).join('') + exclHtml;
        }

        let anExclAberto = false;
        function anExcluir(chaveEnc, cliente) {
            if (!confirm(`Excluir a análise de ${cliente || 'este cliente'} do BI?\n\nEla sai de todos os números (análises, cadastros, ranking). Dá pra restaurar depois em "Excluídas do BI", no fim desta lista.`)) return;
            if (!excluirAnalise(decodeURIComponent(chaveEnc), true)) return;
            anRender();
            showToast('Análise excluída do BI.');
        }
        function anRestaurar(chaveEnc) {
            if (!excluirAnalise(decodeURIComponent(chaveEnc), false)) return;
            anRender();
            showToast('Análise restaurada.');
        }

        // Observação do diretor: mostra o texto salvo; "Editar" abre a caixa (Salvar / Cancelar).
        const anNotaEditando = new Set();
        function anNotaHtml(r, esc) {
            const k = r._chaveAnalise, n = notaAnalise(r), ke = encodeURIComponent(k);
            if (anNotaEditando.has(k)) return `<div class="an-nota mt-2 rounded-lg border border-violet-500/30 bg-violet-500/5 px-3 py-2">
                    <div class="text-[10px] font-black uppercase tracking-wider text-violet-300 mb-1"><i class="fa-solid fa-pen-to-square mr-1"></i>Minha observação</div>
                    <textarea id="anNota-${esc(ke)}" rows="3" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-[12px] text-slate-100" placeholder="Ex.: cobrar extrato do FGTS até sexta; cliente com restrição no Serasa…">${esc(n ? n.txt : '')}</textarea>
                    <div class="flex gap-2 mt-1.5"><button onclick="anNotaSalvar('${ke}')" class="lg-btn lg-btn-pri text-[11px]"><i class="fa-solid fa-check mr-1"></i>Salvar</button><button onclick="anNotaEditar('${ke}', false)" class="lg-btn text-[11px]">Cancelar</button></div>
                </div>`;
            if (n && n.txt) return `<div class="mt-2 rounded-lg border border-violet-500/25 bg-violet-500/5 px-3 py-2">
                    <div class="flex items-center justify-between gap-2 mb-1"><div class="text-[10px] font-black uppercase tracking-wider text-violet-300"><i class="fa-solid fa-note-sticky mr-1"></i>Minha observação <span class="font-semibold normal-case tracking-normal text-slate-500">· ${esc(new Date(n.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }))}</span></div>
                    <button onclick="anNotaEditar('${ke}', true)" class="text-[10px] font-bold text-violet-300 hover:text-violet-200"><i class="fa-solid fa-pen mr-1"></i>Editar</button></div>
                    <div class="text-[12px] text-slate-200 leading-relaxed whitespace-pre-wrap break-words">${esc(n.txt)}</div>
                </div>`;
            return `<button onclick="anNotaEditar('${ke}', true)" class="mt-2 text-[11px] font-bold text-violet-300 hover:text-violet-200"><i class="fa-solid fa-plus mr-1"></i>Adicionar observação</button>`;
        }
        function anNotaEditar(ke, abrir) {
            const k = decodeURIComponent(ke);
            if (abrir) anNotaEditando.add(k); else anNotaEditando.delete(k);
            anRender(true);
            if (abrir) { const t = document.getElementById('anNota-' + ke); if (t) { t.focus(); t.selectionStart = t.value.length; } }
        }
        function anNotaSalvar(ke) {
            const k = decodeURIComponent(ke), t = document.getElementById('anNota-' + ke);
            salvarNotaAnalise(k, t ? t.value : '').then(ok => {
                if (!ok) return;
                anNotaEditando.delete(k);
                anRender(true);
                showToast('Observação salva.');
            });
        }

        function anAlterarStatus(chaveEnc, st) {
            if (!definirStatusAnalise(decodeURIComponent(chaveEnc), st)) { anRender(); return; }
            anRender();
            showToast(st ? `Status alterado para "${st}".` : 'Voltou para o status da planilha/Salesforce.');
        }

        // Quantas estão EM ANÁLISE agora (mês de referência, respeitando os filtros do painel).
        function contarEmAnalise() {
            return anLinhasDoMes().filter(r => anGrupo(r) === 'em_analise').length;
        }
