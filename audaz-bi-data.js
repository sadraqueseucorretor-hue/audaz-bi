// ====== REFERÊNCIA DE SEMANA/MÊS DOS RANKINGS RÁPIDOS ======
        // quickRef = data escolhida (Date) para os cards de Semana e Mês; null = atual. "Hoje" ignora isto.
        let quickRef = null;
        function setQuickRef(val) {
            if (!val) { quickRef = null; }
            else { const p = val.split('-'); quickRef = new Date(parseInt(p[0]), parseInt(p[1]) - 1, parseInt(p[2])); }
            drawQuickRankings();
        }
        function shiftQuickRef(days) {
            const base = quickRef || (isMockDataActive ? new Date(2026, 5, 9) : new Date());
            const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
            d.setDate(d.getDate() + days);
            quickRef = d;
            drawQuickRankings();
        }
        function resetQuickRef() {
            quickRef = null;
            drawQuickRankings();
        }

        // Rankings rápidos estilo Habitnet: Análises/Aprovações (Hoje e Semana) e Vendas (Semana e Mês).
        // Snapshot por data atual; respeita só os filtros de corretor/equipe/construtora/empreendimento.
        let rankingCardsSnapshot = []; // dados "crus" de cada card, na mesma ordem do grid — usado por
                                        // exportRankingCardImage() pra desenhar a imagem via Canvas 2D
                                        // (sem depender de tirar print do DOM, que se mostrou instável).
        // { [cardKey]: { [nomeCorretor]: [linhas...] } } — as linhas por trás de cada número "Feito"
        // dos Rankings Rápidos, pra abrir o detalhamento de clientes ao clicar (openQuickRankingDetail).
        let quickRankingRowsCache = {};
        // { [etapaKey]: [linhas...] } — mesmo padrão, mas pra tira "Produtividade de Hoje" do Funil
        // (openFunnelHojeDetail).
        let funnelHojeRowsCache = {};
        // Os Rankings Rápidos são a seção MAIS PESADA da página: 4.242 elementos de DOM (metade do
        // total), recriados via innerHTML. Redesenhar isso a cada applyFilters() — inclusive no
        // auto-refresh de 15s — com a aba escondida era trabalho 100% jogado fora e uma das causas
        // do travamento. Agora só desenha quando a aba Rankings está aberta; se algo mudou enquanto
        // ela estava fechada, fica pendente e é redesenhada ao entrar (ver switchView).
        let quickRankingsPendente = false;
        let quickRankingMode = localStorage.getItem(`${appId}-quick-ranking-mode`) === 'equipe' ? 'equipe' : 'corretor';
        let orgDashboardScope = null;
        function matchesOrgDashboardScope(row) {
            if (!orgDashboardScope) return true;
            if (orgDashboardScope.kind === 'broker') return orgPersonKey(row?.Corretor) === orgPersonKey(orgDashboardScope.name);
            if (orgDashboardScope.kind === 'team') return rankingTeamKey(getRankingTeamForBroker(row?.Corretor)) === rankingTeamKey(orgDashboardScope.team);
            return true;
        }
        function personMatchesOrgDashboardScope(name) {
            if (!orgDashboardScope) return true;
            if (orgDashboardScope.kind === 'broker') return orgPersonKey(name) === orgPersonKey(orgDashboardScope.name);
            if (orgDashboardScope.kind === 'team') return rankingTeamKey(getRankingTeamForBroker(name)) === rankingTeamKey(orgDashboardScope.team);
            return true;
        }
        function onDashboardFilterChange() { orgDashboardScope = null; applyFilters(); }
        function clearOrgDashboardScope() { orgDashboardScope = null; applyFilters(); }
        function selectOrgDashboardScope(element) {
            const kind = element?.dataset?.orgScope; if (!kind) return;
            const name = element.dataset.orgName || '';
            if (kind === 'regional') { orgDashboardScope = {kind: 'regional'}; document.getElementById('filterCorretor').value = ''; document.getElementById('filterEquipe').value = ''; document.getElementById('filterConstrutora').value = ''; document.getElementById('filterEmpreendimento').value = ''; }
            else if (kind === 'team') {
                const manager = organograma.find(n => n.id === element.dataset.orgManagerId && n.role === 'Gerente');
                if (!manager) return;
                orgDashboardScope = {kind: 'team', managerId: manager.id, name: manager.name, team: manager.equipe || manager.name};
                document.getElementById('filterCorretor').value = ''; document.getElementById('filterEquipe').value = ''; document.getElementById('filterConstrutora').value = ''; document.getElementById('filterEmpreendimento').value = ''; 
            } else {
                orgDashboardScope = {kind: 'broker', name};
                document.getElementById('filterEquipe').value = ''; document.getElementById('filterConstrutora').value = ''; document.getElementById('filterEmpreendimento').value = ''; 
                const select = document.getElementById('filterCorretor');
                if (![...select.options].some(o => o.value === name)) { const option = document.createElement('option'); option.value = name; option.textContent = name; select.appendChild(option); }
                select.value = name;
            }
            switchView('dashboard'); applyFilters();
        }
        function initOrgDashboardClicks() {
            const section = document.getElementById('organogramaSection'); if (!section || section.dataset.scopeClicksReady) return;
            section.dataset.scopeClicksReady = '1';
            // Diretor: número do cartão → clientes; cartão completo do corretor → raio-x (dias sem + funil).
            const acaoDiretor = event => {
                if (!podeVerGestao()) return false;
                const stat = event.target.closest('[data-org-stat]');
                if (stat) { abrirClientesOrgDoElemento(stat); return true; }
                const card = event.target.closest('.og-membro-card');
                if (card) { abrirRaioXCorretor(card.dataset.orgName); return true; }
                const ger = event.target.closest('[data-org-scope="team"]');
                if (ger) { abrirRaioXEquipe(ger.dataset.orgManagerId); return true; }
                return false;
            };
            section.addEventListener('click', event => { if (acaoDiretor(event)) return; const node = event.target.closest('[data-org-scope]'); if (node) selectOrgDashboardScope(node); });
            section.addEventListener('keydown', event => { if (event.key !== 'Enter' && event.key !== ' ') return; if (acaoDiretor(event)) { event.preventDefault(); return; } const node = event.target.closest('[data-org-scope]'); if (node) { event.preventDefault(); selectOrgDashboardScope(node); } });
        }
        function setQuickRankingMode(mode) {
            quickRankingMode = mode === 'equipe' ? 'equipe' : 'corretor';
            saveLocalSetting(`${appId}-quick-ranking-mode`, quickRankingMode);
            drawQuickRankings();
        }
        function rankingTeamKey(team) { return stripDiacritics(String(team || '').trim()).replace(/^equipe\s+/i, '').replace(/\s+/g, ' ').toLocaleLowerCase(); }
        function getConfiguredRankingTeams() {
            const teams = new Map();
            const ordem = n => Number.isFinite(n.ordem) ? n.ordem : 1000 + organograma.indexOf(n);
            organograma.filter(n => n.role === 'Gerente' && n.parentId === 'regional').sort((a, b) => ordem(a) - ordem(b)).forEach(manager => {
                const label = String(manager.equipe || manager.name || '').trim().replace(/^equipe\s+/i, '');
                const key = rankingTeamKey(label);
                if (key && !teams.has(key)) teams.set(key, label);
            });
            return [...teams.values()];
        }
        function canonicalRankingTeamName(team) {
            const label = String(team || '').trim();
            if (!label) return null;
            const key = rankingTeamKey(label);
            const direto = getConfiguredRankingTeams().find(configured => rankingTeamKey(configured) === key);
            if (direto) return direto;
            // Equipe renomeada no organograma: o nome antigo (da planilha) aponta pro nome novo.
            const renomeada = organograma.find(n => n.role === 'Gerente' && n.equipePlanilha && n.equipe && rankingTeamKey(n.equipePlanilha) === key);
            return renomeada ? canonicalRankingTeamName(renomeada.equipe) : null;
        }
        // Linhas da planilha com o nome antigo de uma equipe renomeada no organograma passam a
        // mostrar o nome novo (filtros, gráficos, detalhes). O original fica em _equipePlanilha.
        function aplicarNomesEquipesOrganograma(rows) {
            const mapa = new Map();
            organograma.filter(n => n.role === 'Gerente' && n.equipePlanilha && n.equipe).forEach(n => mapa.set(rankingTeamKey(n.equipePlanilha), n.equipe));
            (rows || []).forEach(r => {
                if (!r) return;
                const original = r._equipePlanilha !== undefined ? r._equipePlanilha : r.Equipe;
                if (!original) return;
                const novo = mapa.get(rankingTeamKey(original));
                if (novo && novo !== original) {
                    if (r._equipePlanilha === undefined) Object.defineProperty(r, '_equipePlanilha', { value: original, enumerable: false, configurable: true, writable: true });
                    r.Equipe = novo;
                } else if (r._equipePlanilha !== undefined) r.Equipe = r._equipePlanilha;
            });
            return rows;
        }
        // Memo por nome: chamado milhares de vezes por atualização. A assinatura do organograma
        // (vínculos, papéis, equipes) + a base invalidam o cache sempre que algo muda.
        // A assinatura é conferida uma vez por ciclo (zera no fim da tarefa atual) e também quando
        // o organograma é salvo (invalidarEquipeCorretor em saveOrganograma).
        let memoEquipeCorretor = { sig: '', map: new Map() };
        let memoEquipeConferido = false;
        function invalidarEquipeCorretor() { memoEquipeConferido = false; memoEquipeCorretor = { sig: '', map: new Map() }; }
        function getRankingTeamForBroker(name) {
            if (!memoEquipeConferido || memoEquipeCorretor.org !== organograma || memoEquipeCorretor.base !== dataset) {
                const sig = organograma.map(n => `${n.id}|${n.name}|${n.role}|${n.parentId}|${n.equipe || ''}|${n.equipePlanilha || ''}`).join('~')
                    + '#' + (dataset ? dataset.length : 0);
                if (memoEquipeCorretor.sig !== sig || memoEquipeCorretor.org !== organograma || memoEquipeCorretor.base !== dataset)
                    memoEquipeCorretor = { sig, org: organograma, base: dataset, map: new Map() };
                memoEquipeConferido = true;
                setTimeout(() => { memoEquipeConferido = false; }, 0);
            }
            const k = String(name || '');
            if (!memoEquipeCorretor.map.has(k)) memoEquipeCorretor.map.set(k, calcEquipeCorretor(name));
            return memoEquipeCorretor.map.get(k);
        }
        function calcEquipeCorretor(name) {
            const managerNode = organograma.find(n => n.role === 'Gerente' && orgPersonKey(n.name) === orgPersonKey(name));
            if (managerNode) return canonicalRankingTeamName(managerNode.equipe || managerNode.name);
            const member = organograma.find(n => ['Corretor','Captador','Estagiário'].includes(n.role) && orgPersonKey(n.name) === orgPersonKey(name));
            const manager = member && organograma.find(n => n.id === member.parentId && n.role === 'Gerente');
            if (manager) return canonicalRankingTeamName(manager.equipe || manager.name);
            const teams = new Map();
            (dataset || []).forEach(row => {
                if (!row.Corretor || orgPersonKey(row.Corretor) !== orgPersonKey(name) || !row.Equipe) return;
                const team = String(row.Equipe).trim();
                teams.set(team, (teams.get(team) || 0) + 1);
            });
            const dataTeam = [...teams.entries()].sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0],'pt-BR'))[0]?.[0];
            return dataTeam ? canonicalRankingTeamName(dataTeam) : null;
        }
        function drawQuickRankings() {
            if (activeView !== 'rankings') { quickRankingsPendente = true; return; }
            quickRankingsPendente = false;
            const grid = document.getElementById('quickRankingsGrid');
            if (!grid) return;
            const modeCorretorBtn = document.getElementById('quickRankModeCorretor');
            const modeEquipeBtn = document.getElementById('quickRankModeEquipe');
            const modeBase = 'px-2.5 py-1 rounded-md text-[10px] font-bold transition';
            if (modeCorretorBtn) modeCorretorBtn.className = modeBase + (quickRankingMode === 'corretor' ? ' bg-brand-600 text-white' : ' text-slate-400 hover:text-white');
            if (modeEquipeBtn) modeEquipeBtn.className = modeBase + (quickRankingMode === 'equipe' ? ' bg-brand-600 text-white' : ' text-slate-400 hover:text-white');
            const metasCorretorBtn = document.getElementById('btnMetasPorCorretor');
            if (metasCorretorBtn) { metasCorretorBtn.classList.remove('hidden'); metasCorretorBtn.innerHTML = `<i class=\"fa-solid fa-bullseye\"></i> Metas por ${quickRankingMode === 'equipe' ? 'Equipe' : 'Corretor'}`; }
            const hojeReal = isMockDataActive ? new Date(2026, 5, 9) : new Date(); // cards "Hoje" = sempre hoje
            const refSM = quickRef || hojeReal;                                    // "Semana" e "Mês" = referência escolhida
            // Sem referência manual: mês comercial corrente (último dos dados). Com referência: mês da data escolhida.
            const lc = (!quickRef && !isMockDataActive) ? (getMesComercialAtualPorData() || getLatestCommercialMonth()) : null;
            const mesAtual = lc ? lc.nome : getMesName(refSM.getMonth() + 1);
            const anoAtual = lc ? lc.ano : refSM.getFullYear();
            // Agendamentos/Compareceu seguem o MESMO mês comercial corrente da planilha principal
            // (o mesmo que o Ritmo do Mês usa) — antes a Agenda detectava seu próprio "mês atual"
            // a partir da Data mais recente lançada NELA, o que a fazia pular pro mês seguinte
            // (ex.: Agosto) antes da planilha principal (ainda em Julho) assim que alguém marcasse
            // uma visita futura — dessincronizando o card daqui do resto do painel. Corrigido a
            // pedido do usuário: usar sempre a mesma referência de mês em tudo.
            const mesAtualAgenda = mesAtual;
            const anoAtualAgenda = anoAtual;
            // Prospecção segue o mesmo mês do resto (12/10/2026) — ver applyFilters.
            const mesAtualProspeccao = mesAtual;
            const anoAtualProspeccao = anoAtual;

            const selCorr = document.getElementById('filterCorretor').value;
            const selEq = document.getElementById('filterEquipe').value;
            const selCons = document.getElementById('filterConstrutora').value;
            const selEmp = document.getElementById('filterEmpreendimento').value;
            // DESATIVAR ≠ EXCLUIR: não filtra as linhas por corretor ativo. O que o corretor já
            // produziu é histórico e continua contando em qualquer período onde ele produziu. Quem
            // está desativado some dos rankings NOVOS naturalmente, porque não gera lançamento novo
            // (e só os ATIVOS são pré-populados com zero mais abaixo) — sem apagar nada do passado.
            const base = dataset.filter(row => {
                if (selCorr && row.Corretor !== selCorr) return false;
                // O vínculo oficial de equipe vem do organograma. A coluna Equipe da planilha
                // pode estar desatualizada, então nunca deve trazer pessoas de outra equipe.
                if (selEq && rankingTeamKey(getRankingTeamForBroker(row.Corretor)) !== rankingTeamKey(selEq)) return false;
                if (selCons && row.Construtora !== selCons) return false;
                if (selEmp && row.Empreendimento !== selEmp) return false;
                if (!matchesOrgDashboardScope(row)) return false;
                return true;
            });

            // cacheKey/row (opcionais) guardam a linha em quickRankingRowsCache pra abrir o
            // detalhamento de clientes ao clicar no número "Feito" de cada card — sem isso, o
            // card só sabia contar, não sabia QUAIS linhas formavam a contagem.
            quickRankingRowsCache = {};
            function addTo(map, nome, vgv, cacheKey, row) {
                if (!nome) return;
                if (!map[nome]) map[nome] = { count: 0, vgv: 0 };
                map[nome].count++;
                map[nome].vgv += (vgv || 0);
                if (cacheKey && row) {
                    if (!quickRankingRowsCache[cacheKey]) quickRankingRowsCache[cacheKey] = {};
                    if (!quickRankingRowsCache[cacheKey][nome]) quickRankingRowsCache[cacheKey][nome] = [];
                    quickRankingRowsCache[cacheKey][nome].push(row);
                }
            }

            // Pré-popula TODOS os corretores ativos com 0 (aparecem mesmo sem registro).
            let ativos = getActiveCorretores();
            if (orgDashboardScope) ativos = ativos.filter(personMatchesOrgDashboardScope);
            if (selCorr) ativos = ativos.filter(n => n === selCorr);
            if (selEq) ativos = ativos.filter(n => rankingTeamKey(getRankingTeamForBroker(n)) === rankingTeamKey(selEq));
            const novoMapa = () => { const m = {}; ativos.forEach(n => { m[n] = { count: 0, vgv: 0 }; }); return m; };
            const prHoje = novoMapa(), prSem = novoMapa(), prMes = novoMapa();
            const agHoje = novoMapa(), agSem = novoMapa(), agMes = novoMapa(), coHoje = novoMapa(), coSem = novoMapa(), coMes = novoMapa();
            const anHoje = novoMapa(), anSem = novoMapa(), anMes = novoMapa(), apHoje = novoMapa(), apSem = novoMapa(), apMes = novoMapa(), vdSem = novoMapa(), vdMes = novoMapa();
            const ehMesCadastro = (row) => {
                const anoC = getMesAno(row['Mês Cadastro']);
                return normalizeMes(row['Mês Cadastro']) === mesAtual && (anoC === null || anoC === anoAtual);
            };
            const ehMesAprovacao = (row) => {
                const mesRef = mesAprovacaoEfetivo(row);
                const anoA = getMesAno(mesRef);
                return normalizeMes(mesRef) === mesAtual && (anoA === null || anoA === anoAtual);
            };
            base.forEach(row => {
                const c = row.Corretor;
                if (checkPeriodMatch(row['Data Cadastro'], 'hoje', hojeReal)) addTo(anHoje, c, 0, 'anHoje', row);
                if (checkPeriodMatch(row['Data Cadastro'], 'semana', refSM)) addTo(anSem, c, 0, 'anSem', row);
                if (ehMesCadastro(row)) addTo(anMes, c, 0, 'anMes', row);
                const aprovado = isAprovado(row['Situação - Analise']);
                if (aprovado && checkPeriodMatch(dataAprovacaoEfetiva(row), 'hoje', hojeReal)) addTo(apHoje, c, 0, 'apHoje', row);
                if (aprovado && checkPeriodMatch(dataAprovacaoEfetiva(row), 'semana', refSM)) addTo(apSem, c, 0, 'apSem', row);
                if (aprovado && ehMesAprovacao(row)) addTo(apMes, c, 0, 'apMes', row);
                if (isVendaModo(row)) {
                    const vgv = getVGV(row);
                    if (checkPeriodMatch(row['Data Ganho'], 'semana', refSM)) addTo(vdSem, c, vgv, 'vdSem', row);
                    const anoG = getMesAno(row['Mês Ganho']);
                    if (normalizeMes(row['Mês Ganho']) === mesAtual && (anoG === null || anoG === anoAtual)) addTo(vdMes, c, vgv, 'vdMes', row);
                }
            });

            // Agenda de Visitas (2ª planilha) — só tem Corretor e Empreendimento em comum com os
            // filtros estruturais daqui em cima; Equipe/Construtora não se aplicam a ela.
            const baseAgenda = agendaDataset.filter(row => {
                if (selCorr && row.Corretor !== selCorr) return false;
                if (selEq && rankingTeamKey(getRankingTeamForBroker(row.Corretor)) !== rankingTeamKey(selEq)) return false;
                if (!matchesOrgDashboardScope(row)) return false;
                if (!agendaMatchesEmpreendimento(row, selEmp)) return false;
                return true; // histórico de corretor desativado continua contando (ver comentário acima)
            });
            // Usa a JANELA REAL do mês comercial (mesma resolução do Funil/Ritmo do Mês), não o
            // mês do calendário inteiro — senão o card "· Mês" contaria linhas fora do período
            // configurado em "Meses Comerciais".
            const janelaAgendamentoMes = resolveJanelaAgendaMes(mesAtualAgenda, anoAtualAgenda, 'agendamentos');
            const janelaVisitaMes = resolveJanelaAgendaMes(mesAtualAgenda, anoAtualAgenda, 'compareceu');
            const ehMesAgenda = (row, metric) => {
                const d = parseDate(agendaDateForMetric(row, metric));
                const janela = metric === 'compareceu' ? janelaVisitaMes : janelaAgendamentoMes;
                return d && d >= janela.inicioReal && d <= janela.fimEstimado;
            };
            baseAgenda.forEach(row => {
                const c = row.Corretor;
                const dataAgendamento = agendaDateForMetric(row, 'agendamentos');
                const dataVisita = agendaDateForMetric(row, 'compareceu');
                if (checkPeriodMatch(dataAgendamento, 'hoje', hojeReal)) addTo(agHoje, c, 0, 'agHoje', row);
                if (checkPeriodMatch(dataAgendamento, 'semana', refSM)) addTo(agSem, c, 0, 'agSem', row);
                if (ehMesAgenda(row, 'agendamentos')) addTo(agMes, c, 0, 'agMes', row);
                if (isCompareceu(row)) {
                    if (checkPeriodMatch(dataVisita, 'hoje', hojeReal)) addTo(coHoje, c, 0, 'coHoje', row);
                    if (checkPeriodMatch(dataVisita, 'semana', refSM)) addTo(coSem, c, 0, 'coSem', row);
                    if (ehMesAgenda(row, 'compareceu')) addTo(coMes, c, 0, 'coMes', row);
                }
            });

            // Prospecção (3ª planilha) — tem coluna própria de Mês Comercial (texto), então o
            // "· Mês" compara direto contra ela (mesmo padrão do "Mês Cadastro" da principal),
            // sem precisar de janela por data como a Agenda precisa.
            const baseProspeccao = prospeccaoDataset.filter(row => {
                if (selCorr && row.Corretor !== selCorr) return false;
                if (selEq && rankingTeamKey(getRankingTeamForBroker(row.Corretor)) !== rankingTeamKey(selEq)) return false;
                if (!matchesOrgDashboardScope(row)) return false;
                if (typeof filtroLeadsPainel !== 'undefined' && filtroLeadsPainel && !passaFiltroLeadsPainel(row)) return false; // chips da janela de leads
                return true; // histórico de corretor desativado continua contando (ver comentário acima)
            });
            const ehMesProspeccao = (row) => {
                const ms = row['_MesComercialNorm'];
                const anoP = getMesAno(ms);
                return normalizeMes(ms) === mesAtualProspeccao && (anoP === null || anoP === anoAtualProspeccao);
            };
            baseProspeccao.forEach(row => {
                const c = row.Corretor;
                if (checkPeriodMatch(row['Cadastro'], 'hoje', hojeReal)) addTo(prHoje, c, 0, 'prHoje', row);
                if (checkPeriodMatch(row['Cadastro'], 'semana', refSM)) addTo(prSem, c, 0, 'prSem', row);
                if (ehMesProspeccao(row)) addTo(prMes, c, 0, 'prMes', row);
            });

            // Sincroniza os controles de referência (Semana/Mês) e o texto de contexto.
            const segAtual = new Date(refSM.getFullYear(), refSM.getMonth(), refSM.getDate());
            const dowAtual = (segAtual.getDay() === 0) ? 6 : (segAtual.getDay() - 1);
            segAtual.setDate(segAtual.getDate() - dowAtual);
            const domAtual = new Date(segAtual); domAtual.setDate(segAtual.getDate() + 6);
            const fmtDDMM = d => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;

            const refInput = document.getElementById('quickRefDate');
            if (refInput) refInput.value = quickRef ? `${refSM.getFullYear()}-${String(refSM.getMonth() + 1).padStart(2, '0')}-${String(refSM.getDate()).padStart(2, '0')}` : '';
            const refHintEl = document.getElementById('quickRefHint');
            if (refHintEl) {
                refHintEl.textContent = quickRef
                    ? `Referência manual — Semana ${fmtDDMM(segAtual)} a ${fmtDDMM(domAtual)} · Mês ${mesAtual}/${anoAtual}. (Os cards "Hoje" continuam em hoje.)`
                    : `Semana atual e mês comercial corrente. Use a data ao lado para ver outra semana/mês.`;
            }
            const btnAtual = document.getElementById('btnQuickRefHoje');
            if (btnAtual) {
                const baseB = "text-[11px] font-bold rounded-lg px-2.5 py-1.5 border transition";
                btnAtual.className = baseB + (quickRef ? ' bg-brand-500 text-white border-brand-500' : ' text-slate-500 border-slate-800');
            }

            // Rótulo do período (data/intervalo) mostrado no cabeçalho de cada card, conforme a
            // cadência. Pra "Mês", usa a mesma janela REAL do mês comercial (registrada em "Meses
            // Comerciais", a mesma que o Ritmo do Mês/Funil usam) em vez do dia 1 ao último dia do
            // calendário — sem isso, o card mostrava "01/07 a 31/07" mesmo quando o mês comercial
            // registrado vai de 06/07 a 07/08, incompatível com o resto do painel.
            const mesIdxAtual = MESES_IDX[mesAtual];
            const configMesAtual = (mesIdxAtual !== undefined) ? getMesComercialConfig(mesAtual, anoAtual) : null;
            const primeiroDiaMes = configMesAtual ? new Date(configMesAtual.inicio + 'T00:00:00')
                : (mesIdxAtual !== undefined) ? new Date(anoAtual, mesIdxAtual, 1) : null;
            const ultimoDiaMes = configMesAtual ? new Date(configMesAtual.fim + 'T00:00:00')
                : (mesIdxAtual !== undefined) ? new Date(anoAtual, mesIdxAtual + 1, 0) : null;
            const periodoPorCadencia = {
                'Hoje':   fmtDDMM(hojeReal),
                'Semana': `${fmtDDMM(segAtual)} a ${fmtDDMM(domAtual)}`,
                'Mês':    primeiroDiaMes ? `${fmtDDMM(primeiroDiaMes)} a ${fmtDDMM(ultimoDiaMes)}` : `${mesAtual}/${anoAtual}`
            };
            const unidadePorCol = { PR: 'prospecções', AG: 'agendamentos', CP: 'comparecimentos', AN: 'análises', AP: 'aprovações', VD: 'vendas' };

            const fmtInt = n => Math.round(n).toLocaleString('pt-BR');
            const initials = nome => nome.split(' ').filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase();
            const cards = [
                { title: 'Prospecção · Hoje',     icon: 'fa-bullhorn',      col: 'PR', map: prHoje, vgv: false, key: 'prHoje', cadence: 'Hoje' },
                { title: 'Prospecção · Semana',   icon: 'fa-bullhorn',      col: 'PR', map: prSem,  vgv: false, key: 'prSem',  cadence: 'Semana' },
                { title: 'Prospecção · Mês',      icon: 'fa-bullhorn',      col: 'PR', map: prMes,  vgv: false, key: 'prMes',  cadence: 'Mês' },
                { title: 'Agendamentos · Hoje',   icon: 'fa-calendar-check', col: 'AG', map: agHoje, vgv: false, key: 'agHoje', cadence: 'Hoje' },
                { title: 'Agendamentos · Semana', icon: 'fa-calendar-check', col: 'AG', map: agSem,  vgv: false, key: 'agSem',  cadence: 'Semana' },
                { title: 'Agendamentos · Mês',    icon: 'fa-calendar-check', col: 'AG', map: agMes,  vgv: false, key: 'agMes',  cadence: 'Mês' },
                { title: 'Compareceu · Hoje',     icon: 'fa-door-open',      col: 'CP', map: coHoje, vgv: false, key: 'coHoje', cadence: 'Hoje' },
                { title: 'Compareceu · Semana',   icon: 'fa-door-open',      col: 'CP', map: coSem,  vgv: false, key: 'coSem',  cadence: 'Semana' },
                { title: 'Compareceu · Mês',      icon: 'fa-door-open',      col: 'CP', map: coMes,  vgv: false, key: 'coMes',  cadence: 'Mês' },
                { title: 'Análises · Hoje',     icon: 'fa-file-lines',   col: 'AN', map: anHoje, vgv: false, key: 'anHoje', cadence: 'Hoje' },
                { title: 'Análises · Semana',   icon: 'fa-file-lines',   col: 'AN', map: anSem,  vgv: false, key: 'anSem',  cadence: 'Semana' },
                { title: 'Análises · Mês',      icon: 'fa-file-lines',   col: 'AN', map: anMes,  vgv: false, key: 'anMes',  cadence: 'Mês' },
                { title: 'Aprovações · Hoje',   icon: 'fa-circle-check', col: 'AP', map: apHoje, vgv: false, key: 'apHoje', cadence: 'Hoje' },
                { title: 'Aprovações · Semana', icon: 'fa-circle-check', col: 'AP', map: apSem,  vgv: false, key: 'apSem',  cadence: 'Semana' },
                { title: 'Aprovações · Mês',    icon: 'fa-circle-check', col: 'AP', map: apMes,  vgv: false, key: 'apMes',  cadence: 'Mês' },
                { title: 'Vendas · Semana',     icon: 'fa-trophy',       col: 'VD', map: vdSem,  vgv: true,  key: 'vdSem',  cadence: 'Semana' },
                { title: 'Vendas · Mês',        icon: 'fa-trophy',       col: 'VD', map: vdMes,  vgv: true,  key: 'vdMes',  cadence: 'Mês' }
            ];

            if (quickRankingMode === 'equipe') {
                const configuredTeams = getConfiguredRankingTeams();
                const selectedTeam = selEq ? configuredTeams.find(team => rankingTeamKey(team) === rankingTeamKey(selEq)) : null;
                const teamNames = new Set(selectedTeam ? [selectedTeam] : configuredTeams);
                cards.forEach(card => {
                    const grouped = Object.fromEntries([...teamNames].map(team => [team, {count:0, vgv:0}]));
                    Object.entries(card.map).forEach(([broker, value]) => {
                        const team = getRankingTeamForBroker(broker);
                        if (!team || !grouped[team]) return;
                        if (selectedTeam && rankingTeamKey(team) !== rankingTeamKey(selectedTeam)) return;
                        grouped[team].count += value.count;
                        grouped[team].vgv += value.vgv;
                        // Clientes da equipe = soma dos clientes dos corretores dela (mesmo critério
                        // da contagem), numa chave própria pra não misturar com o modo Corretores.
                        const doCorretor = (quickRankingRowsCache[card.key] || {})[broker] || [];
                        if (doCorretor.length) {
                            const ck = card.key + '|equipe';
                            if (!quickRankingRowsCache[ck]) quickRankingRowsCache[ck] = {};
                            (quickRankingRowsCache[ck][team] = quickRankingRowsCache[ck][team] || []).push(...doCorretor);
                        }
                    });
                    card.map = grouped;
                });
            }

            rankingCardsSnapshot = [];
            const stageKeyByCol = { PR: 'prospeccao', AG: 'agendamentos', CP: 'compareceu', AN: 'analises', AP: 'aprovacoes', VD: 'vendas' };
            grid.innerHTML = cards.map((card, cardIdx) => {
                const stage = FUNIL_ETAPAS.find(e => e.key === stageKeyByCol[card.col]);
                const stageColor = FUNIL_CORES[stage?.color] || FUNIL_CORES.sky;
                const list = Object.entries(card.map)
                    .map(([nome, v]) => ({ nome, count: v.count, vgv: v.vgv }))
                    .sort((a, b) => {
                        const d = card.vgv ? (b.vgv - a.vgv) : (b.count - a.count);
                        return d !== 0 ? d : a.nome.localeCompare(b.nome);
                    });
                const totalCount = Object.values(card.map).reduce((s, v) => s + v.count, 0);
                const totalVgv = Object.values(card.map).reduce((s, v) => s + v.vgv, 0);

                // O indicador do topo sempre representa a meta geral do período.
                // As metas por equipe continuam independentes e aparecem nas linhas da tabela.
                const meta = getRankingMeta(card.key);
                const pct = meta > 0 ? Math.min(100, Math.round((totalCount / meta) * 100)) : 0;
                const falta = Math.max(0, meta - totalCount);
                const batida = meta > 0 && totalCount >= meta;

                // Meta individual por corretor (para as colunas Falta/Progresso da tabela e o rodapé de destaques)
                const comMetaIndiv = list.map(r => {
                    const m = quickRankingMode === 'equipe' ? getMetaEquipe(r.nome, card.key) : ((metasPorCorretor[r.nome] && metasPorCorretor[r.nome][card.key]) || 0);
                    return m > 0 ? { nome: r.nome, count: r.count, metaC: m, pctC: Math.min(100, Math.round((r.count / m) * 100)), faltaC: Math.max(0, m - r.count) } : null;
                }).filter(Boolean);

                let melhorNome = quickRankingMode === 'equipe' && list.length && (card.vgv ? list[0].vgv : list[0].count) > 0 ? list[0].nome : '—', melhorPct = null;
                if (comMetaIndiv.length) {
                    const best = comMetaIndiv.reduce((a, b) => (b.pctC > a.pctC ? b : a));
                    melhorNome = parseNomeCargo(best.nome).nome;
                    melhorPct = best.pctC;
                }
                let pendenciaLine1 = 'Sem metas', pendenciaLine2 = 'individuais';
                if (comMetaIndiv.length) {
                    const maxFalta = Math.max(...comMetaIndiv.map(r => r.faltaC));
                    if (maxFalta === 0) {
                        pendenciaLine1 = 'Ninguém'; pendenciaLine2 = 'todos em dia';
                    } else {
                        const piores = comMetaIndiv.filter(r => r.faltaC === maxFalta);
                        if (piores.length === 1) {
                            pendenciaLine1 = parseNomeCargo(piores[0].nome).nome;
                            pendenciaLine2 = `${maxFalta} faltando`;
                        } else {
                            pendenciaLine1 = `${piores.length} ${quickRankingMode === 'equipe' ? 'equipes' : 'corretores'}`;
                            pendenciaLine2 = `com ${maxFalta} faltando`;
                        }
                    }
                }

                const CADENCIA_ADJ = { 'Hoje': 'diárias', 'Semana': 'semanais', 'Mês': 'mensais' };
                const unidadeCap = unidadePorCol[card.col].charAt(0).toUpperCase() + unidadePorCol[card.col].slice(1);
                const metaSubtext = `${unidadeCap} ${CADENCIA_ADJ[card.cadence]}`;

                const agora = new Date();
                const pad2 = n => String(n).padStart(2, '0');
                const updatedLabel = `Atualizado em ${pad2(agora.getDate())}/${pad2(agora.getMonth() + 1)} às ${pad2(agora.getHours())}:${pad2(agora.getMinutes())}`;

                rankingCardsSnapshot[cardIdx] = {
                    title: quickRankingMode === 'equipe' ? `Equipes · ${card.title}` : card.title,
                    dimension: quickRankingMode,
                    period: periodoPorCadencia[card.cadence],
                    cadence: card.cadence,
                    unidade: unidadePorCol[card.col],
                    metaSubtext, updatedLabel,
                    showVgv: card.vgv,
                    totalCount, totalVgv, meta, pct, falta, batida,
                    melhorNome, melhorPct, pendenciaLine1, pendenciaLine2,
                    rows: list.map((r, i) => {
                        const m = quickRankingMode === 'equipe' ? getMetaEquipe(r.nome, card.key) : ((metasPorCorretor[r.nome] && metasPorCorretor[r.nome][card.key]) || 0);
                        const { nome, cargo } = parseNomeCargo(r.nome);
                        return {
                            pos: i + 1,
                            nome, cargo,
                            count: r.count,
                            vgv: r.vgv,
                            faltaC: m > 0 ? Math.max(0, m - r.count) : null,
                            pctC: m > 0 ? Math.min(100, Math.round((r.count / m) * 100)) : null,
                            iniciais: initials(r.nome),
                            foto: (corretorFotoImages[r.nome] && corretorFotoImages[r.nome].complete) ? corretorFotoImages[r.nome] : null
                        };
                    })
                };

                const metaStat = rankingsEditMode
                    ? `<input type="number" min="0" value="${meta || ''}" placeholder="meta" onchange="setRankingMeta('${card.key}', this.value)" class="w-14 bg-slate-950 border border-slate-700 text-sm rounded px-1 py-0.5 text-slate-100 text-center font-extrabold focus:border-brand-500 outline-none">`
                    : `<div class="text-base font-extrabold text-white leading-none">${meta || '–'}</div>`;

                let bodyRows;
                if (list.length === 0) {
                    bodyRows = `<tr><td colspan="${card.vgv ? 7 : 6}" class="text-center text-xs text-slate-500 py-6">Sem registros</td></tr>`;
                } else if (quickRankingMode === 'equipe') {
                    bodyRows = list.map((r,i) => {
                        const metaEquipe = getMetaEquipe(r.nome, card.key);
                        const faltaEquipe = metaEquipe > 0 ? Math.max(0, metaEquipe - r.count) : null;
                        const pctEquipe = metaEquipe > 0 ? Math.min(100, Math.round((r.count / metaEquipe) * 100)) : null;
                        const progressoEquipe = pctEquipe === null ? '<span class="text-[10px] text-slate-600">sem meta</span>' : `<div class="flex items-center gap-1"><div class="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden min-w-[20px]"><div class="h-full bg-gradient-to-r ${stageColor.progress}" style="width:${pctEquipe}%"></div></div><span class="text-[10px] font-bold ${stageColor.text} w-8 text-right">${pctEquipe}%</span></div>`;
                        const abrirEq = r.count > 0 ? ` onclick="openQuickRankingTeamDetail('${card.key}', '${r.nome.replace(/'/g, "\\'")}', '${card.title.replace(/'/g, "\\'")}')" title="Ver clientes da equipe ${orgEsc(r.nome)}"` : '';
                        return `<tr${abrirEq} class="border-b border-slate-800/60 hover:bg-slate-800/30 transition ${r.count > 0 ? 'cursor-pointer' : 'opacity-60'}"><td class="py-1.5 pl-2 font-extrabold ${r.count > 0 && i === 0 ? 'text-amber-400' : 'text-slate-500'} text-[11px] align-middle">${i+1}º</td><td class="py-1.5 pr-2"><div class="flex items-center gap-2 min-w-0"><span class="h-6 w-6 shrink-0 rounded-full bg-indigo-500/15 text-indigo-300 flex items-center justify-center"><i class="fa-solid fa-people-group text-[10px]"></i></span><span class="text-xs font-semibold ${r.count ? 'text-slate-100' : 'text-slate-400'} truncate">${orgEsc(r.nome)}</span></div></td><td class="py-1.5 text-center text-xs font-extrabold ${stageColor.text} align-middle${r.count > 0 ? ' underline decoration-dotted underline-offset-2' : ''}">${r.count}</td><td class="py-1.5 text-center text-xs text-slate-300">${metaEquipe || '–'}</td><td class="py-1.5 text-center text-xs font-semibold text-amber-400">${faltaEquipe === null ? '–' : faltaEquipe}</td><td class="py-1.5 pr-3 min-w-[90px]">${progressoEquipe}</td>${card.vgv ? `<td class="py-1.5 pr-2 text-right text-[10px] font-semibold text-indigo-300 whitespace-nowrap align-middle">${fmtInt(r.vgv)}</td>` : ''}</tr>`;
                    }).join('');
                } else {
                    bodyRows = list.map((r, i) => {
                        const zero = r.count === 0;
                        let pos = 'text-slate-500';
                        if (!zero && i === 0) pos = 'text-amber-400'; else if (!zero && i === 1) pos = 'text-slate-300'; else if (!zero && i === 2) pos = 'text-amber-600';

                        const { nome, cargo } = parseNomeCargo(r.nome);
                        const metaC = (metasPorCorretor[r.nome] && metasPorCorretor[r.nome][card.key]) || 0;
                        const faltaC = metaC > 0 ? Math.max(0, metaC - r.count) : null;
                        const pctC = metaC > 0 ? Math.min(100, Math.round((r.count / metaC) * 100)) : null;
                        const pctColor = pctC === null ? 'text-slate-600' : stageColor.text;
                        const progBarMax = card.vgv ? 28 : 70;
                        const progPctCls = card.vgv ? 'text-[10px] w-7' : 'text-[11px] w-8';
                        const progressoCell = pctC === null
                            ? `<span class="text-[10px] text-slate-600">sem meta</span>`
                            : `<div class="flex items-center gap-1"><div class="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden min-w-[20px] max-w-[${progBarMax}px]"><div class="h-full bg-gradient-to-r ${stageColor.progress}" style="width:${pctC}%"></div></div><span class="font-bold ${pctColor} ${progPctCls} text-right">${pctC}%</span></div>`;

                        return `<tr class="border-b border-slate-800/60 hover:bg-slate-800/30 transition ${zero && metaC === 0 ? 'opacity-70' : ''}">
                            <td class="py-1.5 pl-2 font-extrabold ${pos} text-[11px] align-middle">${i + 1}º</td>
                            <td class="py-1.5 pr-2">
                                <div class="flex items-center gap-2 min-w-0">
                                    <div class="relative h-6 w-6 shrink-0" title="${zero ? 'Ainda não enviou documentação neste período' : 'Já enviou documentação neste período'}">
                                        ${corretorAvatarInner(r.nome, 'h-6 w-6', 'text-[8px]', zero ? 'opacity-50' : '')}
                                        ${zero
                                            ? `<span class="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-slate-600 border-2 border-slate-900 flex items-center justify-center"><i class="fa-solid fa-minus text-slate-300" style="font-size:5px"></i></span>`
                                            : `<span class="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ${stageColor.solid} border-2 border-slate-900 flex items-center justify-center"><i class="fa-solid fa-check text-white" style="font-size:5px"></i></span>`}
                                    </div>
                                    <div class="min-w-0 flex items-center gap-1.5">
                                        <span class="text-xs font-semibold ${zero ? 'text-slate-400' : 'text-slate-100'} truncate">${nome}</span>
                                        ${cargo ? `<span class="shrink-0 text-[9px] font-bold text-slate-300 bg-slate-700/60 rounded px-1 py-0.5">${cargo}</span>` : ''}
                                    </div>
                                </div>
                            </td>
                            <td onclick="openQuickRankingDetail('${card.key}', '${r.nome.replace(/'/g, "\\'")}', '${card.title.replace(/'/g, "\\'")}')" class="py-1.5 text-center text-xs font-extrabold ${stageColor.text} align-middle cursor-pointer hover:underline transition" title="Ver clientes">${r.count}</td>
                            <td class="py-1.5 text-center text-xs font-extrabold text-amber-400 align-middle">${faltaC === null ? '–' : faltaC}</td>
                            <td class="py-1.5 ${card.vgv ? 'pr-1.5' : 'pr-3'} align-middle">${progressoCell}</td>
                            ${card.vgv ? `<td class="py-1.5 pr-2 text-right text-[10px] font-semibold text-indigo-300 whitespace-nowrap align-middle">${fmtInt(r.vgv)}</td>` : ''}
                        </tr>`;
                    }).join('');
                }

                return `<div class="rk-card bg-slate-900/60 rounded-xl border border-slate-800 overflow-hidden flex flex-col" data-rk-title="${card.title}" data-rk-index="${cardIdx}">
                    <div class="bg-gradient-to-r ${stageColor.gradient} px-2.5 py-2 flex items-center justify-between gap-2">
                        <div class="flex items-center gap-2 min-w-0">
                            <div class="h-7 w-7 rounded-lg bg-white/15 flex items-center justify-center shrink-0"><i class="fa-solid ${card.icon} text-white text-xs"></i></div>
                            <h4 class="text-sm font-extrabold text-white uppercase truncate">${quickRankingMode === 'equipe' ? 'Equipes · ' : ''}${card.title}</h4>
                        </div>
                        <div class="flex items-center gap-1.5 shrink-0">
                            <div class="bg-white/15 rounded-lg px-2 py-1 text-[10px] font-bold text-white flex items-center gap-1 whitespace-nowrap">
                                <i class="fa-solid fa-calendar-days"></i> ${periodoPorCadencia[card.cadence]}
                            </div>
                            <button onclick="exportRankingCardImage(this)" title="Copiar este ranking como imagem" class="rk-no-export h-7 w-7 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center text-white text-xs transition">
                                <i class="fa-solid fa-camera"></i>
                            </button>
                        </div>
                    </div>

                    <div class="grid grid-cols-4 gap-2 p-2.5">
                        <div class="${stageColor.tint} border ${stageColor.border} rounded-lg p-2 flex items-center gap-2">
                            <div class="h-7 w-7 rounded-full ${stageColor.solid} flex items-center justify-center shrink-0"><i class="fa-solid fa-check text-white text-[10px]"></i></div>
                            <div class="min-w-0">
                                <div class="text-base font-extrabold text-white leading-none">${totalCount}</div>
                                <div class="text-[9px] ${stageColor.text} font-bold uppercase">Feitas</div>
                            </div>
                        </div>
                        <div class="bg-slate-800/40 border border-slate-700 rounded-lg p-2 flex items-center justify-center">
                            <div class="relative h-8 w-8 shrink-0" style="background:conic-gradient(${stageColor.hex} ${pct}%, #1e293b ${pct}% 100%); border-radius:9999px;">
                                <div class="absolute inset-1 bg-slate-900 rounded-full flex items-center justify-center text-[9px] font-extrabold text-white">${pct}%</div>
                            </div>
                        </div>
                        <div class="bg-amber-500/10 border border-amber-500/20 rounded-lg p-2 flex items-center gap-2">
                            <div class="h-7 w-7 rounded-full bg-amber-500 flex items-center justify-center shrink-0"><i class="fa-solid fa-hourglass-half text-white text-[10px]"></i></div>
                            <div class="min-w-0">
                                <div class="text-base font-extrabold text-white leading-none">${falta}</div>
                                <div class="text-[9px] text-amber-400 font-bold uppercase">Faltam</div>
                            </div>
                        </div>
                        <div class="bg-indigo-500/10 border border-indigo-500/20 rounded-lg p-2 flex items-center gap-2">
                            <div class="h-7 w-7 rounded-full bg-indigo-500 flex items-center justify-center shrink-0"><i class="fa-solid fa-bullseye text-white text-[10px]"></i></div>
                            <div class="min-w-0">
                                ${metaStat}
                                <div class="text-[9px] text-indigo-400 font-bold uppercase">Meta</div>
                            </div>
                        </div>
                    </div>

                    <div class="px-2.5 pb-2">
                        <div class="relative h-2 rounded-full bg-slate-800 overflow-visible">
                            <div class="h-full rounded-full bg-gradient-to-r ${stageColor.progress}" style="width:${pct}%"></div>
                        </div>
                        <p class="text-center text-[10px] text-slate-500 mt-1">${totalCount} de ${meta || '–'} ${unidadePorCol[card.col]}</p>
                    </div>

                    <div class="px-1.5 overflow-x-auto flex-1">
                        <table class="w-full border-collapse">
                            <thead class="sticky top-0 bg-slate-900/95">
                                <tr class="text-[10px] text-slate-500 uppercase font-bold border-b border-slate-800">
                                    <th class="py-1.5 pl-2 text-left">#</th>
                                    <th class="py-1.5 text-left">${quickRankingMode === 'equipe' ? 'Equipe' : 'Corretor'}</th>
                                    <th class="py-1.5 text-center">Feito</th>
                                    ${quickRankingMode === 'equipe' ? '<th class="py-1.5 text-center">Meta</th><th class="py-1.5 text-center">Falta</th><th class="py-1.5 pr-3 text-left">Progresso</th>' : '<th class="py-1.5 text-center">Falta</th><th class="py-1.5 pr-3 text-left">Progresso</th>'}
                                    ${card.vgv ? `<th class="py-1.5 pr-2 text-right">VGV</th>` : ''}
                                </tr>
                            </thead>
                            <tbody>${bodyRows}</tbody>
                        </table>
                    </div>

                    <div class="grid grid-cols-3 gap-2 px-2.5 pb-2 pt-1.5 mt-auto text-[10px]">
                        <div class="min-w-0">
                            <p class="${stageColor.text} font-bold flex items-center gap-1 uppercase truncate"><i class="fa-solid fa-trophy"></i> Melhor</p>
                            <p class="text-slate-300 truncate">${melhorNome}${melhorPct !== null ? ` (${melhorPct}%)` : ''}</p>
                        </div>
                        <div class="min-w-0">
                            <p class="text-amber-400 font-bold flex items-center gap-1 uppercase truncate"><i class="fa-solid fa-triangle-exclamation"></i> Pendência</p>
                            <p class="text-slate-300 truncate">${pendenciaLine1} ${pendenciaLine2}</p>
                        </div>
                        <div class="min-w-0">
                            <p class="text-indigo-400 font-bold flex items-center gap-1 uppercase truncate"><i class="fa-solid fa-users"></i> Meta</p>
                            <p class="text-slate-300 truncate">${meta || '–'} ${unidadePorCol[card.col]}</p>
                        </div>
                    </div>
                </div>`;
            }).join('');
        }

        // Exporta um card de Ranking Rápido (o elemento .rk-card mais próximo do botão) como imagem PNG.
        // Tenta copiar direto pra área de transferência; se o navegador não suportar, baixa o arquivo.
        // ===== Exportação do ranking como imagem: desenhada manualmente via Canvas 2D =====
        // Não usa mais html2canvas (tirava "print" do DOM e dava texto fantasma/duplicado em algumas
        // máquinas, de forma consistente e não reproduzível nos nossos testes). Desenhando direto com
        // os dados (rankingCardsSnapshot) o resultado é determinístico e idêntico em qualquer navegador.
        function rrPath(ctx, x, y, w, h, r) {
            const rad = Math.min(r, w / 2, h / 2);
            ctx.beginPath();
            ctx.moveTo(x + rad, y);
            ctx.arcTo(x + w, y, x + w, y + h, rad);
            ctx.arcTo(x + w, y + h, x, y + h, rad);
            ctx.arcTo(x, y + h, x, y, rad);
            ctx.arcTo(x, y, x + w, y, rad);
            ctx.closePath();
        }
        function rrFill(ctx, x, y, w, h, r, style) {
            rrPath(ctx, x, y, w, h, r);
            ctx.fillStyle = style;
            ctx.fill();
        }
        function rrStroke(ctx, x, y, w, h, r, style, lw) {
            rrPath(ctx, x, y, w, h, r);
            ctx.strokeStyle = style;
            ctx.lineWidth = lw;
            ctx.stroke();
        }
        function truncateToWidth(ctx, text, maxWidth) {
            if (ctx.measureText(text).width <= maxWidth) return text;
            let t = text;
            while (t.length > 1 && ctx.measureText(t + '…').width > maxWidth) t = t.slice(0, -1);
            return t + '…';
        }

        function wrapLines(ctx, text, maxWidth, maxLines) {
            const words = String(text).split(' ');
            const lines = [];
            let line = '';
            for (const w of words) {
                const test = line ? `${line} ${w}` : w;
                if (ctx.measureText(test).width > maxWidth && line) {
                    lines.push(line);
                    line = w;
                    if (lines.length === maxLines) break;
                } else {
                    line = test;
                }
            }
            if (line && lines.length < maxLines) lines.push(line);
            return lines;
        }

        function drawRankingCardCanvas(data) {
            const FONT = 'Plus Jakarta Sans, Arial, sans-serif';
            const scale = 2;
            const W = 680, pad = 16, gap = 10;
            const headerH = 64, statsH = 108, progressH = 56, tableHeadH = 28, footerH = 100;
            const rows = data.rows.length ? data.rows : [];
            const rowHeights = rows.length ? rows.map(r => 44 + (r.cargo ? 16 : 0)) : [40];
            const tableRowsH = rowHeights.reduce((s, h) => s + h, 0);
            const tableH = tableHeadH + tableRowsH + 8;
            const H = headerH + statsH + progressH + tableH + footerH;

            const canvas = document.createElement('canvas');
            canvas.width = Math.round(W * scale);
            canvas.height = Math.round(H * scale);
            const ctx = canvas.getContext('2d');
            ctx.scale(scale, scale);
            ctx.textBaseline = 'middle';

            rrFill(ctx, 0, 0, W, H, 16, '#0f172a');
            ctx.save();
            rrPath(ctx, 0, 0, W, H, 16);
            ctx.clip();

            // ---- header ----
            const grad = ctx.createLinearGradient(0, 0, W, 0);
            grad.addColorStop(0, '#1e40af');
            grad.addColorStop(1, '#2563eb');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, W, headerH);

            rrFill(ctx, pad, headerH / 2 - 18, 36, 36, 10, 'rgba(255,255,255,0.18)');
            ctx.fillStyle = '#ffffff';
            ctx.font = `800 17px ${FONT}`;
            ctx.textAlign = 'left';
            ctx.fillText(data.title.toUpperCase(), pad + 48, headerH / 2 + 1);

            ctx.font = `700 12px ${FONT}`;
            const camW = 36;
            const camX = W - pad - camW;
            const badgeTextW = ctx.measureText(data.period).width;
            const badgeW = badgeTextW + 22;
            const badgeX = camX - 10 - badgeW;
            rrFill(ctx, badgeX, headerH / 2 - 15, badgeW, 30, 8, 'rgba(255,255,255,0.18)');
            ctx.fillStyle = '#ffffff';
            ctx.fillText(data.period, badgeX + 11, headerH / 2 + 1);
            rrFill(ctx, camX, headerH / 2 - 15, camW, 30, 8, 'rgba(255,255,255,0.18)');

            // ---- stats (Feitas / Progresso / Faltam / Meta) ----
            const y0 = headerH + 12;
            const statW = (W - pad * 2 - gap * 3) / 4;
            const boxH = statsH - 16;

            const drawIconStatBox = (x, dotColor, value, label, labelColor, subLines) => {
                rrFill(ctx, x, y0, statW, boxH, 12, labelColor.boxBg);
                rrStroke(ctx, x, y0, statW, boxH, 12, labelColor.boxBorder, 1);
                const iconR = 17;
                const iconCx = x + 12 + iconR, iconCy = y0 + 30;
                ctx.beginPath(); ctx.arc(iconCx, iconCy, iconR, 0, Math.PI * 2);
                ctx.fillStyle = dotColor; ctx.fill();
                const textX = iconCx + iconR + 10;
                ctx.textAlign = 'left';
                ctx.fillStyle = '#ffffff';
                ctx.font = `800 20px ${FONT}`;
                ctx.fillText(value, textX, iconCy - 2);
                ctx.fillStyle = labelColor.text;
                ctx.font = `800 10px ${FONT}`;
                ctx.fillText(label, textX, iconCy + 15);
                ctx.fillStyle = '#64748b';
                ctx.font = `600 9px ${FONT}`;
                const subW = x + statW - textX - 8;
                wrapLines(ctx, subLines, subW, 2).forEach((ln, li) => {
                    ctx.fillText(ln, textX, iconCy + 30 + li * 12);
                });
            };

            const emerald = { boxBg: 'rgba(16,185,129,0.12)', boxBorder: 'rgba(16,185,129,0.3)', text: '#34d399' };
            const amber = { boxBg: 'rgba(245,158,11,0.12)', boxBorder: 'rgba(245,158,11,0.3)', text: '#fbbf24' };
            const indigo = { boxBg: 'rgba(99,102,241,0.12)', boxBorder: 'rgba(99,102,241,0.3)', text: '#a5b4fc' };
            const slateBox = { boxBg: 'rgba(30,41,59,0.5)', boxBorder: '#334155', text: '#ffffff' };

            drawIconStatBox(pad, '#10b981', String(data.totalCount), 'FEITAS', emerald, `${data.pct}% da meta`);

            // progresso (donut) — segunda caixa, layout vertical centralizado
            const progX = pad + statW + gap;
            rrFill(ctx, progX, y0, statW, boxH, 12, slateBox.boxBg);
            rrStroke(ctx, progX, y0, statW, boxH, 12, slateBox.boxBorder, 1);
            const donutCx = progX + statW / 2, donutCy = y0 + 30, donutR = 20;
            ctx.beginPath(); ctx.arc(donutCx, donutCy, donutR, 0, Math.PI * 2);
            ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 6; ctx.stroke();
            if (data.pct > 0) {
                ctx.beginPath();
                ctx.arc(donutCx, donutCy, donutR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, data.pct / 100));
                ctx.strokeStyle = '#10b981'; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.stroke(); ctx.lineCap = 'butt';
            }
            ctx.fillStyle = '#ffffff'; ctx.font = `800 12px ${FONT}`; ctx.textAlign = 'center';
            ctx.fillText(`${data.pct}%`, donutCx, donutCy + 1);
            ctx.fillStyle = '#ffffff'; ctx.font = `800 10px ${FONT}`;
            ctx.fillText('PROGRESSO', donutCx, y0 + 62);
            ctx.fillStyle = '#64748b'; ctx.font = `600 9px ${FONT}`;
            ctx.fillText(`${data.totalCount} de ${data.meta || '–'}`, donutCx, y0 + 76);
            ctx.textAlign = 'left';

            drawIconStatBox(pad + (statW + gap) * 2, '#f59e0b', String(data.falta), 'FALTAM', amber, 'Para a meta');
            drawIconStatBox(pad + (statW + gap) * 3, '#6366f1', data.meta ? String(data.meta) : '–', 'META', indigo, data.metaSubtext);

            // ---- progresso geral ----
            const yP = headerH + statsH + 10;
            ctx.textAlign = 'left';
            ctx.fillStyle = '#cbd5e1';
            ctx.font = `800 12px ${FONT}`;
            ctx.fillText('PROGRESSO GERAL', pad, yP);
            ctx.textAlign = 'right';
            ctx.fillStyle = '#64748b';
            ctx.font = `600 11px ${FONT}`;
            ctx.fillText(`${data.totalCount} de ${data.meta || '–'} ${data.unidade}`, W - pad, yP);

            const barY = yP + 14, barH = 12;
            rrFill(ctx, pad, barY, W - pad * 2, barH, 6, '#1e293b');
            const progW = (W - pad * 2) * Math.min(1, data.pct / 100);
            if (progW > 1) {
                const pg = ctx.createLinearGradient(pad, 0, pad + progW, 0);
                if (data.batida) { pg.addColorStop(0, '#059669'); pg.addColorStop(1, '#34d399'); }
                else { pg.addColorStop(0, '#10b981'); pg.addColorStop(1, '#f59e0b'); }
                rrFill(ctx, pad, barY, progW, barH, 6, pg);
            }
            // badge flutuante na ponta do preenchimento
            ctx.font = `800 11px ${FONT}`;
            const pctLbl = `${data.pct}%`;
            const pctLblW = ctx.measureText(pctLbl).width + 16;
            let badgeCx = pad + progW;
            badgeCx = Math.max(pad + pctLblW / 2, Math.min(W - pad - pctLblW / 2, badgeCx));
            rrFill(ctx, badgeCx - pctLblW / 2, barY + barH / 2 - 11, pctLblW, 22, 11, '#f59e0b');
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.fillText(pctLbl, badgeCx, barY + barH / 2 + 1);

            // ---- tabela ----
            const yT = headerH + statsH + progressH;
            const rankW = 30, feitoW = 56, faltaW = 56, progColW = 120, vgvW = data.showVgv ? 90 : 0;
            const nameW = W - pad * 2 - rankW - feitoW - faltaW - progColW - vgvW;
            const xRank = pad, xName = xRank + rankW, xFeito = xName + nameW, xFalta = xFeito + feitoW, xProg = xFalta + faltaW, xVgv = xProg + progColW;

            ctx.textAlign = 'left';
            ctx.fillStyle = '#64748b';
            ctx.font = `800 11px ${FONT}`;
            ctx.fillText('#', xRank, yT + tableHeadH / 2 + 1);
            ctx.fillText('CORRETOR', xName, yT + tableHeadH / 2 + 1);
            ctx.textAlign = 'center';
            ctx.fillText('FEITO', xFeito + feitoW / 2, yT + tableHeadH / 2 + 1);
            ctx.fillText('FALTA', xFalta + faltaW / 2, yT + tableHeadH / 2 + 1);
            ctx.textAlign = 'left';
            ctx.fillText('PROGRESSO', xProg, yT + tableHeadH / 2 + 1);
            if (data.showVgv) { ctx.textAlign = 'right'; ctx.fillText('VGV', xVgv + vgvW, yT + tableHeadH / 2 + 1); }
            ctx.strokeStyle = '#1e293b';
            ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(pad, yT + tableHeadH); ctx.lineTo(W - pad, yT + tableHeadH); ctx.stroke();

            if (rows.length === 0) {
                ctx.fillStyle = '#64748b';
                ctx.font = `600 12px ${FONT}`;
                ctx.textAlign = 'center';
                ctx.fillText('Sem registros', W / 2, yT + tableHeadH + rowHeights[0] / 2 + 1);
            }

            let yCursor = yT + tableHeadH;
            rows.forEach((r, i) => {
                const rh = rowHeights[i];
                const yRow = yCursor;
                const yMid = yRow + rh / 2 - (r.cargo ? 7 : 0);
                if (i > 0) {
                    ctx.strokeStyle = 'rgba(30,41,59,0.7)';
                    ctx.beginPath(); ctx.moveTo(pad, yRow); ctx.lineTo(W - pad, yRow); ctx.stroke();
                }
                const zero = r.count === 0;
                let posColor = '#64748b';
                if (!zero && i === 0) posColor = '#fbbf24'; else if (!zero && i === 1) posColor = '#cbd5e1'; else if (!zero && i === 2) posColor = '#d97706';

                ctx.textAlign = 'left';
                ctx.fillStyle = posColor;
                ctx.font = `800 13px ${FONT}`;
                ctx.fillText(`${r.pos}º`, xRank, yMid + 1);

                // avatar — foto real (já pré-carregada em corretorFotoImages) se tiver, senão
                // iniciais no círculo gradiente, igual ao card na tela.
                const avR = 14;
                const avCx = xName + avR, avCy = yMid;
                ctx.globalAlpha = zero ? 0.5 : 1;
                if (r.foto) {
                    ctx.save();
                    ctx.beginPath(); ctx.arc(avCx, avCy, avR, 0, Math.PI * 2); ctx.clip();
                    const iw = r.foto.naturalWidth || r.foto.width, ih = r.foto.naturalHeight || r.foto.height;
                    const side = Math.min(iw, ih);
                    ctx.drawImage(r.foto, (iw - side) / 2, (ih - side) / 2, side, side, avCx - avR, avCy - avR, avR * 2, avR * 2);
                    ctx.restore();
                } else {
                    const avGrad = ctx.createLinearGradient(avCx - avR, avCy - avR, avCx + avR, avCy + avR);
                    avGrad.addColorStop(0, '#6366f1'); avGrad.addColorStop(1, '#10b981');
                    ctx.beginPath(); ctx.arc(avCx, avCy, avR, 0, Math.PI * 2); ctx.fillStyle = avGrad; ctx.fill();
                    ctx.fillStyle = '#ffffff';
                    ctx.font = `800 10px ${FONT}`;
                    ctx.textAlign = 'center';
                    ctx.fillText(r.iniciais, avCx, avCy + 0.5);
                }
                ctx.globalAlpha = 1;

                // selo de status: verde com check = enviou documentação; cinza com traço = ainda não
                const badgeR = 5, badgeCx = avCx + avR - 2, badgeCy = avCy + avR - 2;
                ctx.beginPath(); ctx.arc(badgeCx, badgeCy, badgeR, 0, Math.PI * 2);
                ctx.fillStyle = zero ? '#475569' : '#10b981';
                ctx.fill();
                ctx.lineWidth = 1.5; ctx.strokeStyle = '#0f172a'; ctx.stroke();
                ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.2;
                if (zero) {
                    ctx.beginPath(); ctx.moveTo(badgeCx - 2, badgeCy); ctx.lineTo(badgeCx + 2, badgeCy); ctx.stroke();
                } else {
                    ctx.beginPath();
                    ctx.moveTo(badgeCx - 2, badgeCy);
                    ctx.lineTo(badgeCx - 0.5, badgeCy + 1.5);
                    ctx.lineTo(badgeCx + 2, badgeCy - 1.5);
                    ctx.stroke();
                }

                ctx.textAlign = 'left';
                ctx.fillStyle = zero ? '#94a3b8' : '#e2e8f0';
                ctx.font = `700 13px ${FONT}`;
                const nameX = xName + avR * 2 + 8;
                ctx.fillText(truncateToWidth(ctx, r.nome, nameW - avR * 2 - 8), nameX, yMid + 1);
                if (r.cargo) {
                    const cargoY = yMid + 16;
                    ctx.font = `700 9px ${FONT}`;
                    const cargoW = ctx.measureText(r.cargo).width + 12;
                    rrFill(ctx, nameX, cargoY - 8, cargoW, 16, 4, 'rgba(51,65,85,0.6)');
                    ctx.fillStyle = '#cbd5e1';
                    ctx.fillText(r.cargo, nameX + 6, cargoY + 1);
                }

                ctx.textAlign = 'center';
                ctx.fillStyle = '#34d399';
                ctx.font = `800 13px ${FONT}`;
                ctx.fillText(String(r.count), xFeito + feitoW / 2, yMid + 1);

                ctx.fillStyle = '#fbbf24';
                ctx.fillText(r.faltaC === null ? '–' : String(r.faltaC), xFalta + faltaW / 2, yMid + 1);

                if (r.pctC !== null) {
                    const barW = 60, barHrow = 7;
                    const barYrow = yMid - barHrow / 2;
                    rrFill(ctx, xProg, barYrow, barW, barHrow, 3.5, '#334155');
                    const fillW = barW * Math.min(1, r.pctC / 100);
                    if (fillW > 0) {
                        const bg = ctx.createLinearGradient(xProg, 0, xProg + barW, 0);
                        bg.addColorStop(0, '#10b981'); bg.addColorStop(1, '#f59e0b');
                        rrFill(ctx, xProg, barYrow, fillW, barHrow, 3.5, bg);
                    }
                    ctx.textAlign = 'left';
                    ctx.fillStyle = r.pctC >= 100 ? '#34d399' : (r.pctC >= 50 ? '#fcd34d' : (r.pctC > 0 ? '#fb923c' : '#fb7185'));
                    ctx.font = `800 11px ${FONT}`;
                    ctx.fillText(`${r.pctC}%`, xProg + barW + 10, yMid + 1);
                } else {
                    ctx.textAlign = 'left';
                    ctx.fillStyle = '#475569';
                    ctx.font = `600 10px ${FONT}`;
                    ctx.fillText('sem meta', xProg, yMid + 1);
                }

                if (data.showVgv) {
                    ctx.textAlign = 'right';
                    ctx.fillStyle = '#a5b4fc';
                    ctx.font = `700 11px ${FONT}`;
                    ctx.fillText(Math.round(r.vgv).toLocaleString('pt-BR'), xVgv + vgvW, yMid + 1);
                }

                yCursor += rh;
            });

            // ---- rodapé: 3 caixas coloridas ----
            const yF = yT + tableHeadH + tableRowsH + 10;
            const colW = (W - pad * 2 - gap * 2) / 3;
            const footerBoxH = footerH - 34;

            const drawFooterBox = (x, style, iconColor, label, line1, line2) => {
                rrFill(ctx, x, yF, colW, footerBoxH, 12, style.boxBg);
                rrStroke(ctx, x, yF, colW, footerBoxH, 12, style.boxBorder, 1);
                ctx.textAlign = 'left';
                ctx.fillStyle = style.text;
                ctx.font = `800 10px ${FONT}`;
                ctx.fillText(label.toUpperCase(), x + 12, yF + 18);
                ctx.fillStyle = '#e2e8f0';
                ctx.font = `700 13px ${FONT}`;
                ctx.fillText(truncateToWidth(ctx, line1, colW - 24), x + 12, yF + 38);
                if (line2) {
                    ctx.fillStyle = style.text;
                    ctx.font = `800 15px ${FONT}`;
                    ctx.fillText(truncateToWidth(ctx, line2, colW - 24), x + 12, yF + 55);
                }
            };

            drawFooterBox(pad, emerald, '#10b981', 'Melhor desempenho', data.melhorNome, data.melhorPct !== null ? `${data.melhorPct}%` : '');
            drawFooterBox(pad + colW + gap, amber, '#f59e0b', 'Pendências', data.pendenciaLine1, data.pendenciaLine2);
            drawFooterBox(pad + (colW + gap) * 2, indigo, '#6366f1', `Meta ${data.cadence.toLowerCase()}`, `${data.meta || '–'} ${data.unidade}`, '');

            // ---- timestamp ----
            ctx.strokeStyle = 'rgba(30,41,59,0.8)';
            ctx.beginPath(); ctx.moveTo(pad, yF + footerBoxH + 10); ctx.lineTo(W - pad, yF + footerBoxH + 10); ctx.stroke();
            ctx.fillStyle = '#64748b';
            ctx.font = `600 10px ${FONT}`;
            ctx.textAlign = 'left';
            ctx.fillText(data.updatedLabel, pad, yF + footerBoxH + 24);

            ctx.restore();
            return canvas;
        }

        let anyRankingExportBusy = false; // trava contra clique duplo enquanto copia/baixa

        async function exportRankingCardImage(btnEl) {
            const card = btnEl.closest('.rk-card');
            const data = card ? rankingCardsSnapshot[parseInt(card.dataset.rkIndex)] : null;
            if (!card || !data) {
                showToast('Não foi possível gerar a imagem.', true);
                return;
            }
            if (anyRankingExportBusy) {
                showToast('Já estou gerando uma imagem — aguarde ela terminar.', true);
                return;
            }
            anyRankingExportBusy = true;
            btnEl.disabled = true;
            const icon = btnEl.querySelector('i');
            const iconClassOriginal = icon ? icon.className : '';
            if (icon) icon.className = 'fa-solid fa-spinner fa-spin';
            try {
                // Espera as fontes carregarem pra garantir que o Canvas 2D desenha com a fonte certa
                // (Plus Jakarta Sans), não com a de fallback do sistema.
                if (document.fonts && document.fonts.ready) await document.fonts.ready;
                const canvas = drawRankingCardCanvas(data);
                const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
                if (!blob) throw new Error('Falha ao gerar imagem');

                const nomeArquivo = `ranking-${(data.title || 'audaz').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
                try {
                    if (!navigator.clipboard || !window.ClipboardItem) throw new Error('Clipboard API indisponível');
                    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
                    showToast(`Imagem de "${data.title}" copiada! Cole onde quiser (Ctrl+V).`);
                } catch (clipErr) {
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url; a.download = nomeArquivo;
                    document.body.appendChild(a); a.click(); document.body.removeChild(a);
                    URL.revokeObjectURL(url);
                    showToast(`Não deu pra copiar direto — baixei a imagem de "${data.title}".`);
                }
            } catch (e) {
                console.warn('Erro ao exportar ranking como imagem:', e);
                showToast('Erro ao gerar a imagem do ranking.', true);
            } finally {
                if (icon) icon.className = iconClassOriginal;
                btnEl.disabled = false;
                anyRankingExportBusy = false;
            }
        }

        function toggleCorretorModal() {
            const m = document.getElementById('corretorModal');
            m.classList.toggle('hidden');
            if (!m.classList.contains('hidden')) renderCorretorRoster();
        }

        function toggleMesesComerciaisModal() {
            const m = document.getElementById('mesesComerciaisModal');
            m.classList.toggle('hidden');
            if (!m.classList.contains('hidden')) {
                resetMesComercialForm();
                renderMesesComerciaisList();
            }
        }

        function toggleProspeccaoModal() {
            const m = document.getElementById('prospeccaoModal');
            m.classList.toggle('hidden');
            if (!m.classList.contains('hidden')) renderProspeccaoMesesList();
        }

        // Preenche o formulário já sugerindo o PRÓXIMO mês comercial: o mês seguinte ao último
        // cadastrado, com início no dia seguinte ao encerramento do anterior — "já deixa salvo
        // essas datas pra eu fazer o próximo".
        function resetMesComercialForm() {
            document.getElementById('mesComercialEditIdx').value = '';
            document.getElementById('mesComercialSalvarBtn').innerHTML = '<i class="fa-solid fa-plus"></i> Novo Mês Comercial';

            const mesSelect = document.getElementById('mesComercialMesInput');
            const anoInput = document.getElementById('mesComercialAnoInput');
            const inicioInput = document.getElementById('mesComercialInicioInput');
            const fimInput = document.getElementById('mesComercialFimInput');

            const ultimo = mesesComerciais.length ? mesesComerciais[mesesComerciais.length - 1] : null;
            if (ultimo && ultimo.fim) {
                const proxIdx = (MESES_IDX[ultimo.nome] + 1) % 12;
                const proxAno = MESES_IDX[ultimo.nome] === 11 ? ultimo.ano + 1 : ultimo.ano;
                mesSelect.value = getMesName(proxIdx + 1);
                anoInput.value = proxAno;
                const proximoInicio = new Date(ultimo.fim + 'T00:00:00');
                proximoInicio.setDate(proximoInicio.getDate() + 1);
                inicioInput.value = proximoInicio.toISOString().slice(0, 10);
                fimInput.value = '';
            } else {
                const hoje = new Date();
                mesSelect.value = getMesName(hoje.getMonth() + 1);
                anoInput.value = hoje.getFullYear();
                inicioInput.value = '';
                fimInput.value = '';
            }
        }

        function salvarMesComercial() {
            const idxStr = document.getElementById('mesComercialEditIdx').value;
            const nome = document.getElementById('mesComercialMesInput').value;
            const ano = parseInt(document.getElementById('mesComercialAnoInput').value) || new Date().getFullYear();
            const inicio = document.getElementById('mesComercialInicioInput').value;
            const fim = document.getElementById('mesComercialFimInput').value;

            if (!inicio || !fim) { showToast('Preencha início e encerramento.', true); return; }
            if (inicio > fim) { showToast('O início precisa ser antes do encerramento.', true); return; }

            const item = { nome, ano, inicio, fim };
            if (idxStr !== '') {
                mesesComerciais[parseInt(idxStr)] = item;
            } else {
                const existenteIdx = mesesComerciais.findIndex(m => m.nome === nome && m.ano === ano);
                if (existenteIdx >= 0) mesesComerciais[existenteIdx] = item;
                else mesesComerciais.push(item);
            }
            mesesComerciais.sort((a, b) => (a.ano - b.ano) || (MESES_IDX[a.nome] - MESES_IDX[b.nome]));

            saveLocalSetting(`${appId}-meses-comerciais`, JSON.stringify(mesesComerciais));
            pushCloudSettings();
            resetMesComercialForm();
            renderMesesComerciaisList();
            if (typeof renderRitmoMesChart === 'function') renderRitmoMesChart();
            showToast(`Mês comercial ${nome}/${ano} salvo.`);
        }

        function editarMesComercial(idx) {
            const item = mesesComerciais[idx];
            if (!item) return;
            document.getElementById('mesComercialEditIdx').value = String(idx);
            document.getElementById('mesComercialMesInput').value = item.nome;
            document.getElementById('mesComercialAnoInput').value = item.ano;
            document.getElementById('mesComercialInicioInput').value = item.inicio;
            document.getElementById('mesComercialFimInput').value = item.fim;
            document.getElementById('mesComercialSalvarBtn').innerHTML = '<i class="fa-solid fa-check"></i> Salvar Alteração';
        }

        function excluirMesComercial(idx) {
            const item = mesesComerciais[idx];
            if (!item) return;
            mesesComerciais.splice(idx, 1);
            saveLocalSetting(`${appId}-meses-comerciais`, JSON.stringify(mesesComerciais));
            pushCloudSettings();
            renderMesesComerciaisList();
            if (typeof renderRitmoMesChart === 'function') renderRitmoMesChart();
            showToast(`Mês comercial ${item.nome}/${item.ano} removido.`);
        }

        function formatDateISO(iso) {
            if (!iso) return '-';
            return formatDate(new Date(iso + 'T00:00:00'));
        }

        function renderMesesComerciaisList() {
            const el = document.getElementById('mesesComerciaisList');
            if (!el) return;
            if (!mesesComerciais.length) {
                el.innerHTML = '<p class="text-xs text-slate-500">Nenhum mês comercial configurado ainda.</p>';
                return;
            }
            el.innerHTML = mesesComerciais.map((m, idx) => `
                <div class="flex items-center gap-3 bg-slate-950/50 rounded-xl border border-slate-800 p-3">
                    <div class="h-9 w-9 shrink-0 rounded-lg bg-sky-500/10 text-sky-400 flex items-center justify-center"><i class="fa-solid fa-calendar-days text-xs"></i></div>
                    <div class="min-w-0 flex-1">
                        <p class="text-sm font-bold text-slate-200">${m.nome}/${m.ano}</p>
                        <p class="text-[11px] text-slate-500">${formatDateISO(m.inicio)} → ${formatDateISO(m.fim)}</p>
                    </div>
                    <button onclick="editarMesComercial(${idx})" class="h-8 w-8 rounded-lg border border-slate-700 text-slate-400 hover:text-brand-400 hover:border-brand-500/40 flex items-center justify-center transition" title="Editar"><i class="fa-solid fa-pen text-xs"></i></button>
                    <button onclick="excluirMesComercial(${idx})" class="h-8 w-8 rounded-lg border border-slate-700 text-slate-400 hover:text-rose-400 hover:border-rose-500/40 flex items-center justify-center transition" title="Excluir"><i class="fa-solid fa-trash text-xs"></i></button>
                </div>
            `).join('');
        }

        function addCorretor() {
            const input = document.getElementById('newCorretorInput');
            // .replace(/\s+/g,' ') colapsa espaço duplo (ex.: copy-paste da planilha) — sem isso,
            // um typo de digitação já entra no roster oficial como um "corretor" diferente, e
            // qualquer nome parecido vindo de outra fonte (Prospecção etc.) não casa com ele.
            const nome = (input.value || '').trim().replace(/\s+/g, ' ');
            if (!nome) return;
            const jaExiste = getAllKnownCorretores().some(n => n.toLowerCase() === nome.toLowerCase());
            if (jaExiste) {
                showToast("Esse corretor já existe.", true);
                input.value = '';
                return;
            }
            addedCorretores.push(nome);
            // Se estava na lista de inativos por algum motivo, garante ativo
            inactiveCorretores = inactiveCorretores.filter(n => n !== nome);
            saveCorretorRoster();
            input.value = '';
            refreshAfterRosterChange();
            showToast(`Corretor "${nome}" adicionado.`);
        }

        function toggleCorretorActive(name) {
            if (inactiveCorretores.includes(name)) {
                inactiveCorretores = inactiveCorretores.filter(n => n !== name);
            } else {
                inactiveCorretores.push(name);
            }
            saveCorretorRoster();
            refreshAfterRosterChange();
        }

        function removeAddedCorretor(name) {
            addedCorretores = addedCorretores.filter(n => n !== name);
            inactiveCorretores = inactiveCorretores.filter(n => n !== name);
            saveCorretorRoster();
            refreshAfterRosterChange();
            showToast(`Corretor "${name}" removido.`);
        }

        function refreshAfterRosterChange() {
            // A seleção do filtro NÃO é mais limpa quando o corretor é desativado: desativar não
            // apaga o histórico, então continuar vendo a produção passada dele (filtrando pelo nome)
            // é justamente o esperado. Ele continua na lista do filtro, marcado como "(inativo)".
            if (!isMockDataActive && dataset.length > 0) {
                populateDynamicFilters();
                applyFilters();
            }
            renderCorretorRoster();
        }

        // ===== FILTRO "EXIBIR CORRETORES" (Ativos / Inativos / Todos) no modal Gerenciar Corretores =====
        let corretorRosterFilter = 'todos'; // 'ativos' | 'inativos' | 'todos'

        function setCorretorRosterFilter(val) {
            corretorRosterFilter = val;
            renderCorretorRoster();
        }

        function renderCorretorRosterFilterPills() {
            const container = document.getElementById('corretorRosterFilterPills');
            if (!container) return;
            const opts = [['ativos', 'Ativos'], ['inativos', 'Inativos'], ['todos', 'Todos']];
            container.innerHTML = opts.map(([val, label]) => {
                const active = corretorRosterFilter === val;
                const circle = active
                    ? '<span class="h-3.5 w-3.5 rounded-full bg-rose-900 border-2 border-rose-700 inline-block shrink-0"></span>'
                    : '<span class="h-3.5 w-3.5 rounded-full border-2 border-slate-700 inline-block shrink-0"></span>';
                const textClass = active ? 'text-slate-100' : 'text-slate-500 hover:text-slate-300';
                return `<button type="button" onclick="setCorretorRosterFilter('${val}')" class="flex items-center gap-1.5 text-xs font-bold ${textClass} transition">${circle}${label}</button>`;
            }).join('');
        }

        function renderCorretorRoster() {
            const list = document.getElementById('corretorRosterList');
            if (!list) return;
            renderCorretorRosterFilterPills();

            const naPlanilha = new Set();
            dataset.forEach(r => { if (r.Corretor) naPlanilha.add(r.Corretor); });

            let todos = getAllKnownCorretores();
            if (corretorRosterFilter === 'ativos') todos = todos.filter(n => isCorretorActive(n));
            else if (corretorRosterFilter === 'inativos') todos = todos.filter(n => !isCorretorActive(n));

            if (todos.length === 0) {
                const msg = getAllKnownCorretores().length === 0
                    ? 'Nenhum corretor ainda. Adicione acima ou conecte a planilha.'
                    : (corretorRosterFilter === 'inativos' ? 'Nenhum corretor inativo.' : 'Nenhum corretor ativo.');
                list.innerHTML = `<p class="text-xs text-slate-500 text-center py-4">${msg}</p>`;
                return;
            }

            list.innerHTML = todos.map(nome => {
                const ativo = isCorretorActive(nome);
                const ehAdicionado = !naPlanilha.has(nome);
                const dot = ativo ? 'bg-brand-500' : 'bg-slate-600';
                const nomeClass = ativo ? 'text-slate-200' : 'text-slate-500 line-through';
                const tag = ehAdicionado
                    ? '<span class="text-[9px] bg-indigo-500/10 text-indigo-400 px-1.5 py-0.5 rounded font-bold uppercase tracking-wide">Pré-cadastrado</span>'
                    : '';
                const toggleBtn = ativo
                    ? `<button onclick="toggleCorretorActive('${nome.replace(/'/g, "\\'")}')" title="Desativar" class="px-2.5 py-1 bg-slate-800 hover:bg-rose-600/20 hover:text-rose-400 text-slate-300 rounded text-[10px] font-bold border border-slate-700 transition">Desativar</button>`
                    : `<button onclick="toggleCorretorActive('${nome.replace(/'/g, "\\'")}')" title="Ativar" class="px-2.5 py-1 bg-brand-600/20 text-brand-400 hover:bg-brand-600/30 rounded text-[10px] font-bold border border-brand-500/30 transition">Ativar</button>`;
                const removeBtn = ehAdicionado
                    ? `<button onclick="removeAddedCorretor('${nome.replace(/'/g, "\\'")}')" title="Remover" class="px-2 py-1 text-slate-500 hover:text-rose-400 rounded text-[10px] transition"><i class="fa-solid fa-trash"></i></button>`
                    : '';
                const nomeEsc = nome.replace(/'/g, "\\'");
                const temFoto = !!corretorFotos[nome];
                const removeFotoBtn = temFoto
                    ? `<button onclick="event.stopPropagation(); removeCorretorFoto('${nomeEsc}')" title="Remover foto" class="absolute -top-1 -right-1 h-3.5 w-3.5 rounded-full bg-rose-600 hover:bg-rose-500 flex items-center justify-center text-white" style="font-size:7px"><i class="fa-solid fa-xmark"></i></button>`
                    : '';
                return `
                    <div class="flex items-center justify-between gap-2 bg-slate-950/40 rounded-lg px-3 py-2 border border-slate-800/60">
                        <div class="flex items-center gap-2.5 min-w-0">
                            <div class="relative h-8 w-8 shrink-0 group cursor-pointer" onclick="triggerCorretorFotoUpload('${nomeEsc}')" title="Clique para ${temFoto ? 'trocar a' : 'adicionar uma'} foto">
                                ${corretorAvatarInner(nome, 'h-8 w-8', 'text-[10px]')}
                                <div class="absolute inset-0 rounded-full bg-black/0 group-hover:bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition"><i class="fa-solid fa-camera text-white" style="font-size:9px"></i></div>
                                ${removeFotoBtn}
                            </div>
                            <span class="h-2 w-2 rounded-full ${dot} shrink-0"></span>
                            <span class="text-xs font-semibold truncate ${nomeClass}">${nome}</span>
                            ${tag}
                        </div>
                        <div class="flex items-center gap-1 shrink-0">
                            ${toggleBtn}
                            ${removeBtn}
                        </div>
                    </div>`;
            }).join('');
        }
        // ===================================================================

        // Geração inteligente de dados fictícios de alta fidelidade
        function generateMockData() {
            const corretores = ['Carlos Silva', 'Ana Paula', 'Ricardo Santos', 'Bruna Oliveira', 'Felipe Costa', 'Juliana Lima', 'Mateus Almeida', 'Patrícia Rocha'];
            const equipes = ['Alpha', 'Vanguard', 'Titanium'];
            const construtoras = ['Cyrela', 'MRV', 'Even', 'Gafisa', 'Direcional'];
            const empreendimentos = ['Residencial Splendor', 'Breeze Condomínio', 'Neo Smart Living', 'Urban Park Club', 'Horizon Corporate', 'Prime View'];
            const situacoesAnalise = ['Aprovado', 'Em Análise', 'Reprovado', 'Pendência Documental'];
            
            let data = [];
            
            for (let i = 1; i <= 120; i++) {
                const id = `REG-${1000 + i}`;
                
                let dateCadastro;
                if (i <= 5) {
                    dateCadastro = new Date(2026, 5, 9);
                } else if (i <= 18) {
                    const dia = Math.floor(Math.random() * 6) + 3;
                    dateCadastro = new Date(2026, 5, dia);
                } else if (i <= 55) {
                    const dia = Math.floor(Math.random() * 9) + 1;
                    dateCadastro = new Date(2026, 5, dia);
                } else if (i <= 100) {
                    const mes = Math.floor(Math.random() * 5); 
                    const dia = Math.floor(Math.random() * 28) + 1;
                    dateCadastro = new Date(2026, mes, dia);
                } else {
                    const mes = Math.floor(Math.random() * 12);
                    const dia = Math.floor(Math.random() * 28) + 1;
                    dateCadastro = new Date(2025, mes, dia);
                }

                const corretor = corretores[Math.floor(Math.random() * corretores.length)];
                let equipe = equipes[0];
                if (['Ana Paula', 'Bruna Oliveira', 'Patrícia Rocha'].includes(corretor)) equipe = equipes[1];
                if (['Ricardo Santos', 'Mateus Almeida'].includes(corretor)) equipe = equipes[2];

                const cliente = `Cliente ${i}`;
                const construtora = construtoras[Math.floor(Math.random() * construtoras.length)];
                const empreendimento = empreendimentos[Math.floor(Math.random() * empreendimentos.length)];
                
                const situacaoAnalise = situacoesAnalise[Math.floor(Math.random() * situacoesAnalise.length)];
                
                let dataAprovacao = '';
                let mesAprovacao = '';
                let dataGanho = '';
                let mesGanho = '';
                let ganho = 'Não';
                let situacaoGanho = 'Perdido';
                
                if (situacaoAnalise === 'Aprovado') {
                    const dateAprov = new Date(dateCadastro);
                    dateAprov.setDate(dateAprov.getDate() + 3);
                    dataAprovacao = formatDate(dateAprov);
                    mesAprovacao = getMesName(dateAprov.getMonth() + 1);

                    if (Math.random() > 0.4) {
                        ganho = 'Sim';
                        situacaoGanho = 'Ganho';
                        const dateGanhoObj = new Date(dateAprov);
                        dateGanhoObj.setDate(dateGanhoObj.getDate() + 5);
                        dataGanho = formatDate(dateGanhoObj);
                        mesGanho = getMesName(dateGanhoObj.getMonth() + 1);
                    }
                }

                const vgv = Math.floor(Math.random() * 950000) + 250000;

                data.push({
                    ID: id,
                    'Data Cadastro': formatDate(dateCadastro),
                    'Mês Cadastro': getMesName(dateCadastro.getMonth() + 1),
                    Corretor: corretor,
                    Equipe: equipe,
                    Cliente: cliente,
                    Construtora: construtora,
                    Empreendimento: empreendimento,
                    'Data Aprovação': dataAprovacao,
                    'Mês Aprovação': mesAprovacao,
                    'Situação - Analise': situacaoAnalise,
                    'Data Ganho': dataGanho,
                    'Mês Ganho': mesGanho,
                    'Ganho': ganho,
                    'Situação - Ganho': situacaoGanho,
                    VGV: vgv
                });
            }
            return data;
        }

        function formatDate(date) {
            const d = date.getDate().toString().padStart(2, '0');
            const m = (date.getMonth() + 1).toString().padStart(2, '0');
            const y = date.getFullYear();
            return `${d}/${m}/${y}`;
        }

        function getMesName(monthNum) {
            const meses = [
                'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
                'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
            ];
            return meses[monthNum - 1];
        }

        // Normaliza formatos como 'junho/2026' ou 'junho' → 'Junho'
        function normalizeMes(str) {
            if (!str) return '';
            const base = str.split('/')[0].trim();
            return base.charAt(0).toUpperCase() + base.slice(1).toLowerCase();
        }

        // Extrai o ano de 'junho/2026' → 2026
        function getMesAno(str) {
            if (!str) return null;
            const parts = str.split('/');
            return parts.length === 2 ? parseInt(parts[1]) : null;
        }

        // Verifica se um campo 'Mês Xxx' (ex: 'junho/2026') bate com o período atual. Se houver mais
        // de um mês comercial selecionado nos pills (selMeses), a linha entra se bater com QUALQUER
        // um deles — é assim que o modo comparativo soma vários meses num só recorte.
        function checkMesPeriodMatch(mesStr, period, referenceDate, selMeses) {
            if (!mesStr) return false;
            const mesNome = normalizeMes(mesStr);
            const mesAno = getMesAno(mesStr);
            if (selMeses && selMeses.length > 0) {
                return selMeses.some(m => {
                    const nome = normalizeMes(m), ano = getMesAno(m);
                    if (period === 'ano') return ano === null || mesAno === null || mesAno === ano;
                    return mesNome === nome && (mesAno === null || ano === null || mesAno === ano);
                });
            }
            const refMesNome = getMesName(referenceDate.getMonth() + 1);
            const refAno = referenceDate.getFullYear();
            if (period === 'mes') return mesNome === refMesNome && (mesAno === null || mesAno === refAno);
            if (period === 'ano') return mesAno === null || mesAno === refAno;
            return true; // hoje/semana tratados por data real
        }

        // ===== MÊS COMERCIAL CORRENTE =====
        // O mês comercial NÃO fecha no fim do calendário (ex.: hoje pode ser 3/jul mas a referência
        // ainda é junho). Por isso o "mês atual" é derivado do ÚLTIMO mês presente nos dados
        // (coluna Mês Cadastro), e não de new Date(). Assim continua em junho até a planilha virar.
        const MESES_IDX = { 'Janeiro':0,'Fevereiro':1,'Março':2,'Abril':3,'Maio':4,'Junho':5,'Julho':6,'Agosto':7,'Setembro':8,'Outubro':9,'Novembro':10,'Dezembro':11 };
        function getLatestCommercialMonth() {
            let best = null;
            (Array.isArray(dataset) ? dataset : []).forEach(r => {
                const nome = normalizeMes(r['Mês Cadastro']);
                const idx = MESES_IDX[nome];
                const ano = getMesAno(r['Mês Cadastro']);
                if (idx === undefined || ano === null) return;
                if (!best || ano > best.ano || (ano === best.ano && idx > best.idx)) best = { ano, idx, nome };
            });
            return best; // { ano, idx, nome } ou null
        }
        // Mês comercial pela DATA (08/11/2026): quando a data da linha cai dentro de um período
        // cadastrado em "Meses Comerciais", o "Mês Cadastro"/"Mês Aprovação"/"Mês Ganho" passa a ser
        // o desse período, mesmo que a planilha diga outro (ex.: cadastro de 05/11 marcado "novembro"
        // com Outubro indo até 09/11). Data fora de qualquer período cadastrado → fica o texto da
        // planilha. O valor original fica guardado (não enumerável) em _mesPlanilha, então mudar ou
        // apagar um período e rodar de novo volta ao que a planilha dizia.
        const MES_DATA_CAMPOS = [['Mês Cadastro', 'Data Cadastro'], ['Mês Aprovação', 'Data Aprovação'], ['Mês Ganho', 'Data Ganho']];
        function alinharMesesComerciaisPorData(rows) {
            if (!Array.isArray(rows) || !rows.length) return 0;
            const periodos = (Array.isArray(mesesComerciais) ? mesesComerciais : []).map(m => ({
                ini: new Date(m.inicio + 'T00:00:00'), fim: new Date(m.fim + 'T00:00:00'),
                rotulo: `${String(m.nome).toLowerCase()}/${m.ano}`
            })).filter(p => !isNaN(p.ini) && !isNaN(p.fim));
            let alterados = 0;
            rows.forEach(r => {
                if (!r || typeof r !== 'object') return;
                if (!r._mesPlanilha) Object.defineProperty(r, '_mesPlanilha', { value: {}, enumerable: false, writable: true });
                MES_DATA_CAMPOS.forEach(([mesF, dataF]) => {
                    if (!(mesF in r._mesPlanilha)) r._mesPlanilha[mesF] = r[mesF];
                    const orig = r._mesPlanilha[mesF];
                    const d = parseDate(r[dataF]);
                    const p = d && periodos.find(x => d >= x.ini && d <= x.fim);
                    const novo = p ? p.rotulo : orig;
                    if (novo !== orig) alterados++;
                    if (r[mesF] !== novo && !(novo === undefined && !(mesF in r))) r[mesF] = novo;
                });
            });
            return alterados;
        }

        // Data de referência do mês comercial corrente (dia 15 do mês, para os cálculos por mês).
        // O mês comercial CONFIGURADO que contém hoje manda (getMesComercialAtualPorData, o mesmo que
        // metas/ritmo já usam). Sem isso, 1 linha da planilha marcada com o mês seguinte antes do fim
        // do mês comercial (cadastro de 05/11 marcado "novembro" com Outubro indo até 09/11) fazia o
        // painel inteiro pular pro mês novo com quase nada (05/11/2026).
        function commercialRefDate(fallback) {
            const cfgHoje = typeof getMesComercialAtualPorData === 'function' ? getMesComercialAtualPorData() : null;
            if (cfgHoje && cfgHoje.idx !== undefined) return new Date(Number(cfgHoje.ano), cfgHoje.idx, 15);
            const lc = getLatestCommercialMonth();
            return lc ? new Date(lc.ano, lc.idx, 15) : fallback;
        }

        // Mesmo raciocínio de "mês corrente = último mês presente nos dados", só que pela Agenda
        // de Visitas (coluna Data, via agendaMesStr) — a Agenda não tem uma coluna de texto "Mês
        // X" como a planilha principal, então sem isso o mês de referência dos Agendamentos/
        // Compareceu ficaria preso ao último "Mês Cadastro" da OUTRA planilha, que pode estar
        // dessincronizada da Agenda (uma planilha pode ter avançado de mês e a outra não ainda).
        function getLatestAgendaCommercialMonth() {
            let best = null;
            (Array.isArray(agendaDataset) ? agendaDataset : []).forEach(r => {
                const ms = agendaMesStr(r);
                const nome = normalizeMes(ms);
                const idx = MESES_IDX[nome];
                const ano = getMesAno(ms);
                if (idx === undefined || ano === null) return;
                if (!best || ano > best.ano || (ano === best.ano && idx > best.idx)) best = { ano, idx, nome };
            });
            return best;
        }
        function commercialRefDateAgenda(fallback) {
            const lc = getLatestAgendaCommercialMonth();
            return lc ? new Date(lc.ano, lc.idx, 15) : fallback;
        }

        // Mesma ideia pra Prospecção (3ª planilha) — usa a coluna '_MesComercialNorm' (já
        // normalizada de "2026/07" pra "julho/2026" no upload) em vez do "Mês Cadastro" da
        // planilha principal, pra não ficar preso ao mês de uma planilha desatualizada em relação
        // à outra.
        function getLatestProspeccaoCommercialMonth() {
            let best = null;
            (Array.isArray(prospeccaoDataset) ? prospeccaoDataset : []).forEach(r => {
                const ms = r['_MesComercialNorm'];
                const nome = normalizeMes(ms);
                const idx = MESES_IDX[nome];
                const ano = getMesAno(ms);
                if (idx === undefined || ano === null) return;
                if (!best || ano > best.ano || (ano === best.ano && idx > best.idx)) best = { ano, idx, nome };
            });
            return best;
        }
        function commercialRefDateProspeccao(fallback) {
            const lc = getLatestProspeccaoCommercialMonth();
            return lc ? new Date(lc.ano, lc.idx, 15) : fallback;
        }

        // Meses comerciais selecionados nos pills (array de strings cruas, ex.: 'junho/2026').
        // Vazio = "Todos" (nenhum filtro de mês ativo, comportamento de sempre).
        function getSelectedMeses() {
            const el = document.getElementById('filterMes');
            return el ? Array.from(el.selectedOptions).map(o => o.value).filter(Boolean) : [];
        }

        // Preenche um <select multiple> preservando quais valores continuam selecionados após o
        // rebuild (chamado a cada auto-atualização — sem isso, a seleção comparativa de meses se
        // perderia a cada 15s quando os filtros são repopulados).
        function fillMultiSelect(selectId, items, selectedValues) {
            const select = document.getElementById(selectId);
            select.innerHTML = '<option value="">Todos</option>';
            items.forEach(item => {
                const opt = document.createElement('option');
                opt.value = item;
                opt.textContent = item;
                if (selectedValues.includes(item)) opt.selected = true;
                select.appendChild(opt);
            });
        }

        // Mês comercial de referência para o Hero de Metas e o Calendário (que assumem um único
        // mês para calcular "dia X de Y"/ritmo): o MAIS RECENTE dos meses selecionados nos pills.
        // Retorna null se nada estiver selecionado — quem chamar cai de volta no mês comercial
        // corrente via getLatestCommercialMonth().
        function getReferenceMesComercial() {
            let best = null;
            getSelectedMeses().forEach(m => {
                const nome = normalizeMes(m);
                const ano = getMesAno(m);
                const idx = MESES_IDX[nome];
                if (idx === undefined || ano === null) return;
                if (!best || ano > best.ano || (ano === best.ano && idx > best.idx)) best = { ano, idx, nome };
            });
            return best;
        }

        // Considera venda/ganho quando Ganho = 'Sim' OU Situação-Ganho contém 'Ganho'
        function isGanho(row) {
            return row['Ganho'] === 'Sim' || (row['Situação - Ganho'] || '').includes('Ganho');
        }
        // Aprovado = a PRIMEIRA palavra da Situação - Analise é "Aprovado".
        // Pega "Aprovado", "Aprovado em validação", "Aprovado Stand By", "Aprovado Stand-by"; ignora "Reprovado", "Não Aprovado".
        function isAprovado(sit) {
            return /^\s*aprovado\b/i.test(sit || '');
        }

        // ===== AGENDA DE VISITAS (2ª planilha, independente): Status agendada|compareceu|nao_compareceu =====
        function normalizeAgendaStatus(s) {
            return (s || '').toString().trim().toLowerCase().replace(/\s+/g, '_');
        }
        function isCompareceu(row) { return normalizeAgendaStatus(row['Status']) === 'compareceu'; }
        function isNaoCompareceu(row) { return normalizeAgendaStatus(row['Status']) === 'nao_compareceu'; }
        function isAgendaPendente(row) { return normalizeAgendaStatus(row['Status']) === 'agendada'; }

        // A agenda separa o dia em que o compromisso foi cadastrado do dia da visita marcada.
        // Se a planilha trouxer uma coluna específica para visita realizada, ela tem prioridade.
        // Cache por linha: a função é chamada centenas de milhares de vezes por atualização da tela
        // e normalizar as colunas a cada chamada deixava o BI lento. As datas de uma linha não mudam
        // (reimportar cria objetos novos), então guardar o resultado por linha é seguro.
        const cacheDataAgenda = new WeakMap();
        function agendaDateForMetric(row, metric = 'agendamentos') {
            if (!row || typeof row !== 'object') return null;
            let c = cacheDataAgenda.get(row);
            if (c && metric in c) return c[metric];
            const normalized = Object.fromEntries(Object.entries(row).map(([key, value]) => [stripDiacritics(key).toLowerCase().replace(/[^a-z0-9]/g, ''), value]));
            const keys = metric === 'compareceu'
                ? ['datadavisita','datavisita','datacompareceu','datacomparecimento','datarealizacaovisita','datarealizadavisita','data']
                : ['datadecadastro','datacadastro','dataemquefoiagendado','dataagendamento','dataagendada','data'];
            let val = null;
            for (const key of keys) if (normalized[key]) { val = normalized[key]; break; }
            if (!c) { c = {}; cacheDataAgenda.set(row, c); }
            c[metric] = val;
            return val;
        }
        // Mês/ano derivado da data própria da etapa da agenda — agendamentos pela data de cadastro,
        // visitas pela data em que compareceu. Mantém compatibilidade se a origem só tiver "Data".
        // A data manda pelo período cadastrado em "Meses Comerciais" (ex.: 08/11 cai em Outubro se
        // Outubro vai de 05/10 a 09/11); só sem período cadastrado cai no mês do calendário.
        // ===== Regra única de mês comercial por DATA (agenda, visitas e leads) =====
        // Mês cadastrado em "Meses Comerciais": vale o período cadastrado.
        // Mês sem cadastro: começa no dia seguinte ao fim do mês anterior (se cadastrado; senão dia 1)
        // e termina na véspera do próximo mês cadastrado (se cadastrado; senão no último dia do mês).
        // Ex.: Novembro até 07/12 e Dezembro sem cadastro → Dezembro = 08/12 a 31/12.
        function isoLocal(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
        function janelaMesComercialPadrao(idx, ano) {
            const nome = getMesName(idx + 1);
            const cfg = getMesComercialConfig(nome, ano);
            if (cfg) return { inicio: cfg.inicio, fim: cfg.fim, cadastrado: true };
            const ant = idx === 0 ? getMesComercialConfig('Dezembro', ano - 1) : getMesComercialConfig(getMesName(idx), ano);
            const prox = idx === 11 ? getMesComercialConfig('Janeiro', ano + 1) : getMesComercialConfig(getMesName(idx + 2), ano);
            let ini = new Date(ano, idx, 1), fim = new Date(ano, idx + 1, 0);
            if (ant) { ini = new Date(ant.fim + 'T00:00:00'); ini.setDate(ini.getDate() + 1); }
            if (prox) { fim = new Date(prox.inicio + 'T00:00:00'); fim.setDate(fim.getDate() - 1); }
            return { inicio: isoLocal(ini), fim: isoLocal(fim), cadastrado: false };
        }
        // Data → { idx, ano } do mês comercial (testa o mês do calendário e os vizinhos).
        function mesComercialDaData(d) {
            const iso = isoLocal(d);
            const cfg = mesesComerciais.find(m => iso >= m.inicio && iso <= m.fim);
            if (cfg) return { idx: MESES_IDX[normalizeMes(cfg.nome)], ano: cfg.ano };
            for (const delta of [0, -1, 1]) {
                let idx = d.getMonth() + delta, ano = d.getFullYear();
                if (idx < 0) { idx = 11; ano--; } else if (idx > 11) { idx = 0; ano++; }
                const j = janelaMesComercialPadrao(idx, ano);
                if (iso >= j.inicio && iso <= j.fim) return { idx, ano };
            }
            // Folga entre dois meses cadastrados (ex.: 08–09/08, Julho até 07/08 e Agosto a partir
            // de 10/08): fica no mês que acabou de fechar.
            const anterior = mesesComerciais.filter(m => m.fim < iso).sort((a, b) => b.fim.localeCompare(a.fim))[0];
            if (anterior) return { idx: MESES_IDX[normalizeMes(anterior.nome)], ano: anterior.ano };
            return { idx: d.getMonth(), ano: d.getFullYear() };
        }
        function agendaMesStr(row, metric = (isCompareceu(row) ? 'compareceu' : 'agendamentos')) {
            const d = parseDate(agendaDateForMetric(row, metric));
            if (!d) return null;
            const m = mesComercialDaData(d);
            return `${getMesName(m.idx + 1)}/${m.ano}`;
        }
        // Resolve a janela REAL (início/fim) de um mês comercial X/ano pra Agenda de Visitas —
        // config manual do painel "Meses Comerciais" quando existir, senão a mesma inferência por
        // sliding-window (data mais antiga lançada com esse mês, trava de 10 dias) usada em toda
        // parte. Reaproveitada tanto por getJanelaMesComercial() (Funil/Ritmo do Mês) quanto por
        // agendaMatchesRef() — pra a CONTAGEM nunca discordar do INTERVALO mostrado na tela (antes,
        // a contagem usava o mês do calendário inteiro enquanto a tela já mostrava a janela real).
        // Memo da janela: sem mês cadastrado o cálculo varre a agenda inteira, e ele é pedido uma vez
        // por linha — isso deixava cada filtro com segundos de travamento. Invalida quando muda a
        // base filtrada ou o cadastro de Meses Comerciais.
        let janelaAgendaMemo = { base: null, meses: '', map: new Map() };
        function resolveJanelaAgendaMes(mesNome, ano, metric = 'agendamentos') {
            const mesesSig = JSON.stringify(mesesComerciais);
            if (janelaAgendaMemo.base !== filteredAgendaDataset || janelaAgendaMemo.meses !== mesesSig || janelaAgendaMemo.len !== (filteredAgendaDataset || []).length) {
                janelaAgendaMemo = { base: filteredAgendaDataset, meses: mesesSig, len: (filteredAgendaDataset || []).length, map: new Map() };
            }
            const memoKey = `${mesNome}|${ano}|${metric}`;
            if (!janelaAgendaMemo.map.has(memoKey)) janelaAgendaMemo.map.set(memoKey, calcJanelaAgendaMes(mesNome, ano, metric));
            const j = janelaAgendaMemo.map.get(memoKey);
            return { inicioReal: new Date(j.inicioReal), fimEstimado: new Date(j.fimEstimado), diasNoMes: j.diasNoMes };
        }
        function calcJanelaAgendaMes(mesNome, ano) {
            const j = janelaMesComercialPadrao(MESES_IDX[mesNome], ano);
            const inicioReal = new Date(j.inicio + 'T00:00:00'), fimEstimado = new Date(j.fim + 'T00:00:00');
            return { inicioReal, fimEstimado, diasNoMes: Math.max(1, Math.round((fimEstimado - inicioReal) / 86400000) + 1) };
        }

        // Confere Hoje/Semana/Mês/Ano (+ multi-seleção de Mês Comercial e pills de Semana) pela
        // Data da visita. Pra Mês/Ano usa a JANELA REAL (resolveJanelaAgendaMes), não o mês do
        // calendário — senão contaria linhas fora do período que a tela mostra.
        function agendaMatchesRef(row, refDate, metric = (isCompareceu(row) ? 'compareceu' : 'agendamentos')) {
            const d = parseDate(agendaDateForMetric(row, metric));
            if (!d) return false;
            if (typeof filtroDatasAtivo === 'function' && filtroDatasAtivo()) return dentroFiltroDatas(d);
            const useMesRef = (currentPeriod === 'mes' || currentPeriod === 'ano') && !isMockDataActive;
            let matchesPeriod = false;
            if (useMesRef) {
                if (currentPeriod === 'ano') {
                    const selMeses = getSelectedMeses();
                    matchesPeriod = selMeses.length > 0
                        ? selMeses.some(m => (getMesAno(m) || refDate.getFullYear()) === d.getFullYear())
                        : d.getFullYear() === refDate.getFullYear();
                } else {
                    const selMeses = getSelectedMeses();
                    if (selMeses.length > 0) {
                        matchesPeriod = selMeses.some(m => {
                            const nome = normalizeMes(m), ano = getMesAno(m);
                            if (!nome || ano === null) return false;
                            const { inicioReal, fimEstimado } = resolveJanelaAgendaMes(nome, ano, metric);
                            return d >= inicioReal && d <= fimEstimado;
                        });
                    } else {
                        // Usa o mesmo mês comercial de referência do Painel.
                        const nome = getMesName(refDate.getMonth() + 1);
                        const ano = refDate.getFullYear();
                        const { inicioReal, fimEstimado } = resolveJanelaAgendaMes(nome, ano, metric);
                        matchesPeriod = d >= inicioReal && d <= fimEstimado;
                    }
                }
            } else {
                matchesPeriod = checkPeriodMatch(agendaDateForMetric(row, metric), currentPeriod, refDate);
            }
            if (!matchesPeriod) return false;

            // A semana selecionada também precisa recortar Mês/Ano; antes o retorno antecipado
            // dessas janelas ignorava o filtro semanal na Agenda de Visitas.
            const selSemana = document.getElementById('filterSemana').value;
            if (selSemana) {
                const semanaObj = getSemanaRangeParaMetrica(metric, selSemana);
                if (!semanaObj || d < semanaObj.inicio || d > semanaObj.fim) return false;
            }
            return true;
        }
        // Filtro de Empreendimento na Agenda: a planilha tem DUAS colunas candidatas
        // ("Empreendimento" e "empreendimento preferencia", quase sempre com uma delas em
        // branco) e a digitação é livre (não é um dropdown controlado como na planilha
        // principal) — por isso compara sem diferenciar maiúsculas/espaços, contra as duas
        // colunas, em vez de igualdade exata (que perderia quase todo mundo por causa da
        // caixa/coluna diferente).
        function agendaMatchesEmpreendimento(row, selEmpreendimento) {
            if (!selEmpreendimento) return true;
            const sel = selEmpreendimento.trim().toLowerCase();
            const a = (row['Empreendimento'] || '').trim().toLowerCase();
            const b = (row['empreendimento preferencia'] || '').trim().toLowerCase();
            return a === sel || b === sel;
        }

        // ===== PROSPECÇÃO / LEADS (3ª planilha, sem link ao vivo — upload manual de CSV) =====
        // Converte "2026/07" (formato da coluna Mês Comercial dessa planilha) pro padrão
        // "julho/2026" usado em todo o resto do app (normalizeMes/getMesAno/checkMesPeriodMatch),
        // pra reaproveitar toda a lógica de mês comercial já existente sem duplicar nada.
        function normalizeProspeccaoMes(raw) {
            if (!raw) return null;
            const m = /^(\d{4})\s*\/\s*(\d{1,2})$/.exec(String(raw).trim());
            if (!m) return null;
            const ano = parseInt(m[1]), mesNum = parseInt(m[2]);
            if (mesNum < 1 || mesNum > 12) return null;
            return `${getMesName(mesNum)}/${ano}`;
        }

        // Remove acentos pra comparar nomes ("Eduardo Prudencio" vs "Eduardo Prudêncio")
        // sem diferenciar grafia com/sem diacrítico.
        // Função pura chamada milhões de vezes por atualização (nomes de corretor/equipe se repetem):
        // memo simples, zerado se crescer demais.
        const memoSemAcento = new Map();
        function stripDiacritics(str) {
            const k = String(str);
            let v = memoSemAcento.get(k);
            if (v === undefined) {
                v = k.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                if (memoSemAcento.size > 20000) memoSemAcento.clear();
                memoSemAcento.set(k, v);
            }
            return v;
        }

        // "Nome - Cargo" (ex.: "Sadraque Ribeiro - Acesso Gerente") vira nome + badge de cargo.
        // Global (nao so de drawQuickRankings) pra normalizeProspeccaoCorretor tambem poder
        // comparar so a parte do nome, ignorando o cargo.
        function parseNomeCargo(nomeCompleto) {
            const m = nomeCompleto.match(/^(.+?)\s*[-\u2013]\s*(.+)$/);
            return m ? { nome: m[1].trim(), cargo: m[2].trim() } : { nome: nomeCompleto, cargo: null };
        }

        // A planilha de Prospeccao costuma exportar o corretor em CAIXA ALTA e/ou SEM ACENTO
        // ("EDSON LUIS", "Eduardo Prudencio") e sem o cargo ("Sadraque Ribeiro", enquanto o
        // roster tem "Sadraque Ribeiro - Acesso Gerente"). Casa sem diferenciar maiusculas,
        // acentos, nem cargo -- sem isso, o mesmo corretor apareceria duplicado (uma entrada
        // "de verdade" e outra em caixa alta/sem acento/sem cargo) no roster, fotos e rankings.
        function normalizeProspeccaoCorretor(nomeRaw) {
            if (!nomeRaw) return nomeRaw;
            // .replace(/\s+/g,' ') colapsa espaço duplo/invisível (ex.: "Thales  Araujo" vindo de
            // um copy-paste da planilha) — sem isso, 2 grafias que só diferem no espaçamento
            // escapavam do .trim() e viravam 2 corretores "diferentes" no ranking.
            const trimmed = String(nomeRaw).trim().replace(/\s+/g, ' ');
            const known = getAllKnownCorretores();
            const chave = n => stripDiacritics(parseNomeCargo(n).nome.replace(/\s+/g, ' ')).toLowerCase();
            const trimmedKey = chave(trimmed);
            const match = known.find(n => chave(n) === trimmedKey);
            if (match) return match;
            return trimmed.toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());
        }

        // Reconstrói prospeccaoDataset (usado pelo resto do app) juntando as linhas de TODOS os
        // meses carregados em prospeccaoPorMes. Renormaliza o Corretor de cada linha de novo aqui
        // (não só no upload) pra "curar" duplicatas de nome que já tenham sido salvas antes da
        // comparação de nomes considerar acentos (ex.: "Eduardo Prudencio" x "Eduardo Prudêncio").
        const CORRETOR_PADRAO_SEM_CORRETOR = 'Sadraque Ribeiro';
        function rebuildProspeccaoDataset() {
            // normalizeProspeccaoCorretor só consegue canonizar nomes que já existem no roster
            // oficial (dataset principal + corretores cadastrados). Um corretor que só aparece na
            // Prospecção (nunca lançou análise nem foi cadastrado manualmente) não tem com o que
            // casar ali — por isso, aqui embaixo, a 1ª grafia encontrada de cada nome (por
            // acento/maiúscula/cargo) vira o padrão pras próximas linhas com a mesma chave, mesmo
            // sem estar no roster oficial. Sem isso, "Thales Araujo" e uma 2ª grafia ligeiramente
            // diferente (espaço, acento) apareciam como 2 corretores distintos nos rankings.
            const chave = n => stripDiacritics(parseNomeCargo(n).nome.replace(/\s+/g, ' ')).toLowerCase();
            const canonicalPorChave = {};
            prospeccaoDataset = Object.values(prospeccaoPorMes).flatMap(m => m.rows).map(row => {
                // Lead sem corretor (CRM com "Nome do corretor" vazio, DV On sem atendente) fica
                // com o regional, Sadraque Ribeiro (pedido do gestor, 31/10/2026). Feito aqui, na
                // montagem, e não no arquivo: se o CRM distribuir o lead depois, o novo upload
                // (mesmo ID) traz o corretor certo e substitui.
                const semCorretor = !String(row.Corretor || '').trim();
                let norm = normalizeProspeccaoCorretor(semCorretor ? CORRETOR_PADRAO_SEM_CORRETOR : row.Corretor);
                if (norm) {
                    const key = chave(norm);
                    if (canonicalPorChave[key]) norm = canonicalPorChave[key];
                    else canonicalPorChave[key] = norm;
                }
                return norm === row.Corretor ? row : Object.assign({}, row, { Corretor: norm });
            });
        }

        let localStorageWarningShown = false;
        function saveLocalSetting(key, value) {
            try {
                localStorage.setItem(key, value);
                localStorageWarningShown = false;
                return true;
            } catch (error) {
                console.warn(`Falha ao salvar configuração local (${key}):`, error);
                updateSettingsSyncStatus('error', 'Falha ao salvar neste navegador · verifique o espaço disponível');
                if (!localStorageWarningShown) {
                    showToast('Não foi possível salvar neste navegador. Libere espaço e tente novamente.', true);
                    localStorageWarningShown = true;
                }
                return false;
            }
        }

        function saveProspeccaoLocal() {
            const porMesCsv = {};
            Object.keys(prospeccaoPorMes).forEach(mes => { porMesCsv[mes] = prospeccaoPorMes[mes].csvText; });
            return saveLocalSetting(`${appId}-prospeccao-por-mes`, JSON.stringify(porMesCsv));
        }

        // Recebe um CSV (de um upload OU vindo do Firestore/localStorage) e agrupa as linhas pelo
        // PRÓPRIO "Mês Comercial" de cada uma — cada mês encontrado substitui só aquele slot em
        // prospeccaoPorMes (um upload novo de "Julho" atualiza só Julho, sem apagar Agosto já
        // carregado antes). Linhas sem mês reconhecível são descartadas (não têm onde entrar).
        // Regra de negócio: a operação não trabalha domingo, então um lead cuja data de Cadastro
        // caiu num domingo (ex.: formulário automático do site, fora do expediente) conta como se
        // tivesse entrado na segunda-feira seguinte — em TUDO que usa essa data (Hoje/Semana,
        // sequência de dias ativos, régua de dias, Ritmo da Semana). Ajustado uma única vez aqui, na
        // ingestão do CSV (upload manual, sync da nuvem e boot do localStorage passam TODOS por
        // applyProspeccaoCsvText), pra todo o resto do app herdar o ajuste automaticamente sem
        // precisar saber que ele existe. Guarda a data original em _CadastroOriginal (auditoria).
        function ajustarCadastroDomingoParaSegunda(row) {
            const d = parseDate(row['Cadastro']);
            if (d && d.getDay() === 0) {
                const seg = new Date(d);
                seg.setDate(seg.getDate() + 1);
                row['_CadastroOriginal'] = row['Cadastro'];
                row['Cadastro'] = `${String(seg.getDate()).padStart(2, '0')}/${String(seg.getMonth() + 1).padStart(2, '0')}/${seg.getFullYear()}`;
            }
            return row;
        }

        function applyProspeccaoCsvText(csvText, opts) {
            const silent = opts && opts.silent;
            const results = Papa.parse(csvText, { header: true, skipEmptyLines: true });
            if (!results.data || results.data.length === 0 || results.data[0].ID === undefined || results.data[0].Corretor === undefined) {
                if (!silent) showToast("Erro: colunas da Prospecção não batem (esperado ID, Corretor, Mês Comercial...).", true);
                return false;
            }
            const rows = normalizeAgendaRows(results.data); // reaproveita o trim de chaves com espaço sobrando
            const porMes = {};
            let semMes = 0;
            rows.forEach(row => {
                const norm = normalizeProspeccaoMes(row['Mês Comercial'] || row['Mes Comercial'] || row['Mês Com.'] || row['Mês Com']);
                row['_MesComercialNorm'] = norm;
                // Essa planilha costuma vir com o nome do corretor em CAIXA ALTA ("EDSON LUIS"),
                // diferente do resto do app ("Edson Luis") — sem isso, cada lead viraria um
                // corretor "novo" e duplicado nos rankings/roster em vez de somar no mesmo.
                row.Corretor = normalizeProspeccaoCorretor(row.Corretor);
                ajustarCadastroDomingoParaSegunda(row);
                if (!norm) { semMes++; return; }
                if (!porMes[norm]) porMes[norm] = [];
                porMes[norm].push(row);
            });
            const mesesEncontrados = Object.keys(porMes);
            if (mesesEncontrados.length === 0) {
                if (!silent) showToast('Nenhuma linha com "Mês Comercial" reconhecível (formato esperado: 2026/07).', true);
                return false;
            }
            mesesEncontrados.forEach(mes => {
                const rowsDoMes = porMes[mes];
                prospeccaoPorMes[mes] = {
                    csvText: Papa.unparse(rowsDoMes.map(r => { const c = Object.assign({}, r); delete c._MesComercialNorm; delete c._CadastroOriginal; return c; })),
                    rows: rowsDoMes,
                    uploadedAt: Date.now()
                };
            });
            rebuildProspeccaoDataset();
            saveProspeccaoLocal();
            if (!silent) {
                const aviso = semMes > 0 ? ` (${semMes} linha(s) sem "Mês Comercial" reconhecível, ignoradas)` : '';
                showToast(`Prospecção: ${mesesEncontrados.join(', ')} atualizado(s) — ${rows.length - semMes} leads${aviso}.`);
                // Só empurra pra nuvem numa ação real do usuário (upload/remover) — carregar do
                // cache local no boot não deve reenviar (evita sobrescrever uma versão mais nova
                // que outro dispositivo tenha salvo enquanto este estava sem abrir).
                enviarProspeccaoNuvem(mesesEncontrados);
            }
            renderProspeccaoMesesList();
            applyFilters();
            return true;
        }

        function handleProspeccaoFileInput(evt) {
            const file = evt.target.files && evt.target.files[0];
            if (!file) return;
            evt.target.value = '';
            // PDF do DV On (relatório "Print_leads - Lead Manager").
            if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
                file.arrayBuffer()
                    .then(textoDoPdf)
                    .then(applyProspeccaoLeadsDvOn)
                    .catch(err => { console.warn('Falha ao ler PDF do DV On:', err); showToast('Não foi possível ler esse PDF.', true); });
                return;
            }
            // Excel do CRM (31/10/2026): relatório de oportunidades com "Nome do corretor" completo.
            if (/\.(xlsx|xls)$/i.test(file.name)) {
                carregarSheetJs().then(() => {
                    const reader = new FileReader();
                    reader.onload = (e) => {
                        try {
                            const wb = XLSX.read(new Uint8Array(e.target.result), { type: 'array', cellDates: true });
                            const ws = wb.Sheets[wb.SheetNames[0]];
                            const matriz = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
                            if (ehExcelAgendamentosSf(matriz)) { applyAgendamentosSalesforce(matriz); return; }
                            const linhasXlsx = XLSX.utils.sheet_to_json(ws, { defval: '', raw: true });
                            if (ehExcelC2S(linhasXlsx)) applyProspeccaoLeadsC2S(linhasXlsx);
                            else applyProspeccaoLeadsCrm(linhasXlsx);
                        } catch (err) {
                            console.warn('Falha ao ler Excel da Prospecção:', err);
                            showToast('Não foi possível ler esse Excel.', true);
                        }
                    };
                    reader.onerror = () => showToast("Não foi possível ler esse arquivo.", true);
                    reader.readAsArrayBuffer(file);
                }).catch(() => showToast('Não deu pra carregar o leitor de Excel (sem internet?).', true));
                return;
            }
            const reader = new FileReader();
            reader.onload = (e) => {
                const texto = e.target.result;
                // CSV exportado do mesmo relatório do CRM (sem as colunas ID/Corretor do padrão antigo).
                const cab = (texto.split(/\r?\n/)[0] || '');
                if (/nome do corretor/i.test(stripDiacritics(cab))) {
                    applyProspeccaoLeadsCrm(Papa.parse(texto, { header: true, skipEmptyLines: true }).data);
                    return;
                }
                applyProspeccaoCsvText(texto);
            };
            reader.onerror = () => showToast("Não foi possível ler esse arquivo.", true);
            reader.readAsText(file, 'UTF-8');
        }

        // SheetJS só é baixado quando alguém anexa um Excel (não pesa no carregamento do BI).
        let sheetJsPromise = null;
        function carregarSheetJs() {
            if (window.XLSX) return Promise.resolve();
            if (!sheetJsPromise) {
                sheetJsPromise = new Promise((resolve, reject) => {
                    const s = document.createElement('script');
                    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
                    s.onload = () => resolve();
                    s.onerror = () => { sheetJsPromise = null; reject(); };
                    document.head.appendChild(s);
                });
            }
            return sheetJsPromise;
        }

        // ===== LEADS DO CRM (Excel novo, 31/10/2026) =====
        // O relatório traz o corretor com NOME COMPLETO ("FRANCISCO YAGO FREIRE DOS SANTOS"),
        // enquanto o BI usa nome + sobrenome ("Yago Freire"). Casa quando TODAS as palavras do
        // nome do BI aparecem, na mesma ordem, no nome completo (sem acento/maiúscula). Exceções
        // que não seguem essa regra ficam em ALIASES_CORRETOR_CRM.
        const ALIASES_CORRETOR_CRM = {
            'eduardo dos santos da silva': 'Eduardo Prudêncio'
        };
        function chaveNomeCrm(n) {
            return stripDiacritics(parseNomeCargo(String(n || '')).nome).toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
        }
        function mapearCorretorCrm(nomeCompleto) {
            const chave = chaveNomeCrm(nomeCompleto);
            if (!chave) return { nome: '', reconhecido: true };
            const alias = ALIASES_CORRETOR_CRM[chave];
            if (alias) return { nome: normalizeProspeccaoCorretor(alias), reconhecido: true };
            const palavras = chave.split(' ');
            const contemEmOrdem = (tokens) => {
                let i = 0;
                for (const p of palavras) { if (p === tokens[i]) i++; if (i === tokens.length) return true; }
                return false;
            };
            const candidatos = getAllKnownCorretores()
                .map(n => ({ n, tokens: chaveNomeCrm(n).split(' ').filter(Boolean) }))
                .filter(c => c.tokens.length >= 2 && contemEmOrdem(c.tokens))
                .sort((a, b) => b.tokens.length - a.tokens.length);
            // Empate entre 2 nomes do BI com a mesma quantidade de palavras = ambíguo, não chuta.
            if (candidatos.length && (candidatos.length === 1 || candidatos[0].tokens.length > candidatos[1].tokens.length)) {
                return { nome: candidatos[0].n, reconhecido: true };
            }
            return { nome: normalizeProspeccaoCorretor(nomeCompleto), reconhecido: false };
        }

        // Mês comercial da data do lead, na mesma régua da planilha principal:
        // 1º) períodos configurados em "Meses Comerciais" (ex.: Outubro = 05/10 a 05/11);
        // 2º) dia fora desses períodos (buraco entre um mês e outro) → o "Mês Cadastro" que a
        //     planilha principal usou pra análises com essa mesma Data Cadastro (o mais frequente);
        // 3º) nem a planilha tem esse dia → mês do calendário.
        function mesComercialDaDataProspeccao(d) {
            const m = mesComercialDaData(d);
            return `${m.ano}/${String(m.idx + 1).padStart(2, '0')}`;
        }

        // Contato do cliente (telefone/e-mail) dos leads do CRM, por ID da oportunidade.
        // Fica SÓ neste navegador (não vai pra nuvem): o BI é público e o documento de
        // configurações no Firestore é legível por qualquer um — nome do cliente já aparece,
        // mas telefone/e-mail não podem vazar. Aparece no detalhamento de clientes (Prospecção).
        let contatosProspeccao = {};
        try { contatosProspeccao = JSON.parse(localStorage.getItem(`${appId}-prospeccao-contatos`) || '{}') || {}; } catch (e) { contatosProspeccao = {}; }
        function contatoProspeccao(id) {
            return (id && contatosProspeccao[id]) || null;
        }

        // ===== CONTATOS NA NUVEM, SÓ PRA DIRETOR (31/10/2026) =====
        // Telefone/e-mail dos leads vão pro Firestore num documento SEPARADO e PRIVADO
        // (privado/contatos-prospeccao) — nunca no config/settings, que é público. Só sincroniza
        // com login de diretor E depois de confirmar que a regra do Firestore realmente bloqueia
        // esse documento pra quem não está logado: lê o doc com uma 2ª instância do Firebase SEM
        // login; se a leitura passar, a regra está aberta e NADA é enviado (fica só local + aviso).
        // Regra esperada no Console: match /privado/{doc} { allow read, write: if request.auth != null; }
        let contatosUnsub = null;
        let contatosNuvemSegura = null;      // null = ainda não verificado · true/false = resultado
        let contatosVieramDaNuvem = false;
        let contatosStatus = { estado: 'deslogado', msg: '' };
        const docContatosNuvem = () => fbDb.collection('privado').doc('contatos-prospeccao');

        function regrasContatosSeguras() {
            if (contatosNuvemSegura !== null) return Promise.resolve(contatosNuvemSegura);
            try {
                const app = (firebase.apps || []).find(a => a.name === 'checagem-regras') || firebase.initializeApp(firebaseConfig, 'checagem-regras');
                return app.firestore().collection('privado').doc('contatos-prospeccao').get()
                    .then(() => (contatosNuvemSegura = false)) // leu sem login → regra aberta
                    .catch(err => {
                        if (err && err.code === 'permission-denied') return (contatosNuvemSegura = true);
                        return false; // erro de rede etc.: não decide agora, tenta de novo depois
                    });
            } catch (e) { return Promise.resolve(false); }
        }

        function setContatosStatus(estado, msg) {
            contatosStatus = { estado, msg };
            const el = document.getElementById('prospeccaoContatosStatus');
            if (!el) return;
            const estilo = {
                ok: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
                aberto: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
                deslogado: 'border-slate-700 bg-slate-950/60 text-slate-400',
                verificando: 'border-slate-700 bg-slate-950/60 text-slate-400'
            }[estado] || 'border-slate-700 bg-slate-950/60 text-slate-400';
            el.className = `mb-4 rounded-lg border p-2.5 text-[11px] leading-relaxed ${estilo}`;
            el.innerHTML = msg;
        }

        // ===== PROSPECÇÃO NA NUVEM: 1 DOCUMENTO POR MÊS COMERCIAL =====
        // Cada mês fica em prospeccao/{AAAA-MM} = { mes, csvText, uploadedAt }, fora do
        // config/settings — aquele documento tem teto de 1 MB e os leads (30–47 KB por mês) já
        // ocupavam quase metade; ao estourar, TODAS as configurações parariam de salvar.
        // Leitura pública como o config; escrita só com login. Regra esperada no Console:
        //   match /prospeccao/{doc} { allow read: if true; allow write: if request.auth != null; }
        // Transição: enquanto o config/settings ainda tiver o campo antigo prospeccaoPorMes, ele
        // continua valendo (somado aos docs novos). O login de diretor copia cada mês pro doc dele
        // e só depois de conferir no servidor apaga o campo antigo (migrarProspeccaoLegado).
        let prospeccaoUnsub = null;
        let prospeccaoDocsNuvem = null;    // { 'Outubro/2026': { csvText, uploadedAt } } · null = coleção não lida do servidor
        let prospeccaoLegadoNuvem = null;  // campo antigo config/settings.prospeccaoPorMes · null = não existe mais
        let prospeccaoLegadoLido = false;  // config/settings já chegou ao menos uma vez
        let migrandoProspeccao = false;
        let avisoRegraProspeccao = false;
        const prospeccaoAplicada = {};     // mes -> csvText da nuvem já aplicado (não reprocessa a cada snapshot)

        function prospeccaoDocId(mes) {
            const idx = MESES_IDX[normalizeMes(mes)], ano = getMesAno(mes);
            return (idx === undefined || !ano) ? null : `${ano}-${String(idx + 1).padStart(2, '0')}`;
        }

        function setProspeccaoNuvemStatus(estado) {
            const el = document.getElementById('prospeccaoNuvemStatus');
            if (!el) return;
            if (estado === 'ok' || !isDiretor) { el.classList.add('hidden'); return; }
            el.className = 'mb-4 rounded-lg border p-2.5 text-[11px] leading-relaxed border-rose-500/40 bg-rose-500/10 text-rose-300';
            el.innerHTML = estado === 'regra'
                ? '<i class="fa-solid fa-key mr-1"></i> <b>Falta liberar a Prospecção no Firebase.</b> Cada mês agora fica num documento próprio (o de configurações estava perto do limite de 1 MB). No Firebase Console → Firestore → Regras, acrescente:<pre class="mt-1.5 p-2 rounded bg-slate-950 text-[10px] text-emerald-300 whitespace-pre-wrap select-all">match /prospeccao/{doc} {\n  allow read: if true;\n  allow write: if request.auth != null;\n}</pre>Até lá, os meses continuam no documento antigo e neste navegador.'
                : '<i class="fa-solid fa-triangle-exclamation mr-1"></i> Não foi possível salvar a Prospecção na nuvem agora (sem conexão?). Os leads continuam neste navegador.';
            el.classList.remove('hidden');
        }

        function tratarErroProspeccaoNuvem(err) {
            console.warn('Prospecção (nuvem) erro:', err);
            const regra = err && err.code === 'permission-denied';
            setProspeccaoNuvemStatus(regra ? 'regra' : 'erro');
            if (regra && avisoRegraProspeccao) return; // a migração tenta a cada snapshot do config: avisa uma vez só
            if (regra) avisoRegraProspeccao = true;
            if (isDiretor) showToast(regra ? 'Prospecção não sincronizada: falta a regra do Firebase (veja na janela de Prospecção).' : 'Falha ao sincronizar a Prospecção. Os leads continuam neste navegador.', true);
        }

        function startProspeccaoSync() {
            if (!fbDb || prospeccaoUnsub) return;
            prospeccaoUnsub = fbDb.collection('prospeccao').onSnapshot(snap => {
                // Sem conexão o SDK pode entregar um snapshot vazio do cache — não serve pra
                // decidir que um mês foi removido.
                if (snap.metadata && snap.metadata.fromCache && snap.empty) return;
                const docs = {};
                snap.forEach(d => {
                    const v = d.data() || {};
                    if (typeof v.mes === 'string' && typeof v.csvText === 'string' && v.csvText) docs[v.mes] = v;
                });
                prospeccaoDocsNuvem = docs;
                aplicarProspeccaoNuvem();
            }, err => {
                prospeccaoUnsub = null; // o listener morre no erro; o próximo login tenta de novo
                if (err && err.code === 'permission-denied') setProspeccaoNuvemStatus('regra');
                console.warn('Prospecção (nuvem) leitura:', err);
            });
        }

        // Junta o campo antigo do config (se ainda existir) com os docs por mês (que prevalecem) e
        // aplica no que está carregado. Só remove um mês local quando as DUAS fontes já foram lidas.
        function aplicarProspeccaoNuvem() {
            const nuvem = {};
            Object.keys(prospeccaoLegadoNuvem || {}).forEach(mes => {
                const t = prospeccaoLegadoNuvem[mes];
                if (typeof t === 'string' && t) nuvem[mes] = { csvText: t, uploadedAt: null };
            });
            Object.keys(prospeccaoDocsNuvem || {}).forEach(mes => { nuvem[mes] = prospeccaoDocsNuvem[mes]; });
            let mudou = false;
            try {
                if (prospeccaoDocsNuvem && prospeccaoLegadoLido) {
                    Object.keys(prospeccaoPorMes).forEach(mes => {
                        if (!nuvem[mes]) { delete prospeccaoPorMes[mes]; delete prospeccaoAplicada[mes]; mudou = true; }
                    });
                }
                Object.keys(nuvem).forEach(mes => {
                    const n = nuvem[mes];
                    if (prospeccaoAplicada[mes] === n.csvText && prospeccaoPorMes[mes]) return;
                    if (applyProspeccaoCsvText(n.csvText, { silent: true })) {
                        prospeccaoAplicada[mes] = n.csvText;
                        if (n.uploadedAt && prospeccaoPorMes[mes]) prospeccaoPorMes[mes].uploadedAt = n.uploadedAt;
                        mudou = true;
                    }
                });
            } catch (e) { console.warn(e); }
            if (mudou) {
                rebuildProspeccaoDataset();
                saveProspeccaoLocal();
                renderProspeccaoMesesList();
                if (appBooted && typeof applyFilters === 'function') applyFilters();
                if (appBooted && typeof integAvisarDadosNovos === 'function') integAvisarDadosNovos('leads e status');
            }
        }

        function enviarProspeccaoNuvem(meses) {
            if (!fbDb || !isDiretor) {
                updateSettingsSyncStatus('local', 'Prospecção salva só neste navegador · entre como diretor para sincronizar');
                return Promise.resolve(false);
            }
            const batch = fbDb.batch();
            let n = 0;
            (meses || []).forEach(mes => {
                const m = prospeccaoPorMes[mes], id = prospeccaoDocId(mes);
                if (!m || !id) return;
                batch.set(fbDb.collection('prospeccao').doc(id), { mes, csvText: m.csvText, uploadedAt: m.uploadedAt || Date.now(), _updatedAt: Date.now() });
                prospeccaoAplicada[mes] = m.csvText;
                n++;
            });
            if (!n) return Promise.resolve(false);
            return batch.commit()
                .then(() => {
                    setProspeccaoNuvemStatus('ok');
                    updateSettingsSyncStatus('saved', `Prospecção sincronizada às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`);
                    return true;
                })
                .catch(err => { tratarErroProspeccaoNuvem(err); return false; });
        }

        function apagarProspeccaoNuvem(mes) {
            delete prospeccaoAplicada[mes];
            if (!fbDb || !isDiretor) return Promise.resolve(false);
            const id = prospeccaoDocId(mes);
            const tarefas = [];
            if (id) tarefas.push(fbDb.collection('prospeccao').doc(id).delete());
            // Durante a transição o mês ainda pode estar no campo antigo — sem tirar de lá, voltaria.
            if (prospeccaoLegadoNuvem && mes in prospeccaoLegadoNuvem) {
                tarefas.push(fbDb.collection('config').doc('settings').update(new firebase.firestore.FieldPath('prospeccaoPorMes', mes), firebase.firestore.FieldValue.delete()));
            }
            return Promise.all(tarefas).then(() => true).catch(err => { tratarErroProspeccaoNuvem(err); return false; });
        }

        // Copia cada mês do campo antigo config/settings.prospeccaoPorMes pro doc próprio (sem
        // sobrescrever um doc que já exista — ele é mais novo), confere no servidor que TODOS os
        // meses estão lá e só então apaga o campo antigo. Qualquer falha no meio deixa o campo
        // antigo intacto (nada se perde) e tenta de novo no próximo login.
        function migrarProspeccaoLegado() {
            if (migrandoProspeccao || !fbDb || !isDiretor || !prospeccaoLegadoNuvem) return;
            const legado = prospeccaoLegadoNuvem;
            const meses = Object.keys(legado).filter(mes => typeof legado[mes] === 'string' && legado[mes] && prospeccaoDocId(mes));
            const col = fbDb.collection('prospeccao');
            migrandoProspeccao = true;
            Promise.all(meses.map(mes => col.doc(prospeccaoDocId(mes)).get({ source: 'server' })))
                .then(snaps => {
                    const batch = fbDb.batch();
                    let n = 0;
                    snaps.forEach((snap, i) => {
                        if (snap.exists && snap.data() && snap.data().csvText) return;
                        const mes = meses[i];
                        const uploadedAt = (prospeccaoPorMes[mes] && prospeccaoPorMes[mes].uploadedAt) || Date.now();
                        batch.set(snap.ref, { mes, csvText: legado[mes], uploadedAt, _updatedAt: Date.now(), _migradoDoConfig: true });
                        n++;
                    });
                    return n ? batch.commit() : null;
                })
                .then(() => Promise.all(meses.map(mes => col.doc(prospeccaoDocId(mes)).get({ source: 'server' }))))
                .then(snaps => {
                    const faltando = meses.filter((mes, i) => !(snaps[i].exists && snaps[i].data() && snaps[i].data().csvText));
                    if (faltando.length) throw new Error('Migração da Prospecção incompleta: ' + faltando.join(', '));
                    return fbDb.collection('config').doc('settings').update({ prospeccaoPorMes: firebase.firestore.FieldValue.delete() });
                })
                .then(() => {
                    setProspeccaoNuvemStatus('ok');
                    if (meses.length) showToast(`Prospecção: ${meses.length} mês(es) movidos pra documentos próprios na nuvem.`);
                })
                .catch(tratarErroProspeccaoNuvem)
                .finally(() => { migrandoProspeccao = false; });
        }

        function iniciarContatosNuvem(user) {
            if (contatosUnsub) { contatosUnsub(); contatosUnsub = null; }
            if (!fbDb) return;
            if (!user) {
                // Saiu: tira deste navegador os contatos que vieram da nuvem (voltam no próximo login).
                if (contatosVieramDaNuvem) {
                    contatosProspeccao = {};
                    try { localStorage.removeItem(`${appId}-prospeccao-contatos`); } catch (e) {}
                    contatosVieramDaNuvem = false;
                }
                setContatosStatus('deslogado', '<i class="fa-solid fa-lock mr-1"></i> Telefone e e-mail dos leads ficam na nuvem, protegidos: <b>entre como diretor</b> pra ver em qualquer aparelho.');
                return;
            }
            setContatosStatus('verificando', '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Verificando a proteção dos contatos no Firebase…');
            regrasContatosSeguras().then(seguro => {
                if (!seguro) {
                    setContatosStatus('aberto', contatosNuvemSegura === false
                        ? '<i class="fa-solid fa-triangle-exclamation mr-1"></i> <b>Contatos NÃO enviados pra nuvem:</b> a regra do Firebase ainda deixa qualquer pessoa ler. Telefone e e-mail ficam só neste navegador até a regra ser ajustada.'
                        : '<i class="fa-solid fa-wifi mr-1"></i> Não deu pra verificar a proteção do Firebase agora (sem conexão?). Contatos ficam só neste navegador por enquanto.');
                    return;
                }
                contatosUnsub = docContatosNuvem().onSnapshot(snap => {
                    const nuvem = (snap.exists && snap.data() && snap.data().contatos) || {};
                    // Contatos que só existem aqui (anexados antes da sincronização) sobem pra nuvem.
                    const soLocal = Object.keys(contatosProspeccao).filter(id => !nuvem[id]);
                    contatosProspeccao = Object.assign({}, contatosProspeccao, nuvem);
                    contatosVieramDaNuvem = true;
                    saveLocalSetting(`${appId}-prospeccao-contatos`, JSON.stringify(contatosProspeccao));
                    if (soLocal.length) enviarContatosNuvem(Object.fromEntries(soLocal.map(id => [id, contatosProspeccao[id]])));
                    setContatosStatus('ok', `<i class="fa-solid fa-shield-halved mr-1"></i> <b>${Object.keys(contatosProspeccao).length} contatos sincronizados na nuvem</b> — visíveis só com login de diretor, em qualquer aparelho.`);
                }, err => {
                    console.warn('Contatos (nuvem) erro:', err);
                    setContatosStatus('aberto', err && err.code === 'permission-denied'
                        ? '<i class="fa-solid fa-key mr-1"></i> <b>Falta liberar o diretor no Firebase.</b> A área protegida dos contatos existe, mas a regra ainda bloqueia até o login. No Firebase Console → Firestore → Regras, acrescente:<pre class="mt-1.5 p-2 rounded bg-slate-950 text-[10px] text-emerald-300 whitespace-pre-wrap select-all">match /privado/{doc} {\n  allow read, write: if request.auth != null;\n}</pre>Até lá, telefone e e-mail ficam só neste navegador.'
                        : '<i class="fa-solid fa-triangle-exclamation mr-1"></i> Não foi possível ler os contatos da nuvem. Ficam só neste navegador por enquanto.');
                });
            });
        }

        function enviarContatosNuvem(parcial) {
            if (!fbDb || !isDiretor || contatosNuvemSegura !== true || !parcial || !Object.keys(parcial).length) return Promise.resolve(false);
            return docContatosNuvem().set({ contatos: parcial, _updatedAt: Date.now() }, { merge: true })
                .then(() => true)
                .catch(err => { console.warn('Falha ao enviar contatos:', err); return false; });
        }
        function dataLeadCrm(v) {
            if (v instanceof Date && !isNaN(v)) return v;
            if (typeof v === 'number' && v > 20000) { // número de série do Excel
                const d = new Date(Math.round((v - 25569) * 86400000));
                return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
            }
            const s = String(v || '').trim();
            let m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(s);
            if (m) return new Date(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2] - 1, +m[1]);
            m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
            if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
            return null;
        }

        // Converte o relatório do CRM pro formato que o resto do BI já entende (ID, Cliente,
        // Corretor, Equipe, Situação, Cadastro, Mês Comercial) e JUNTA com o que já estava
        // carregado nos mesmos meses, pelo ID da oportunidade — anexar um relatório parcial
        // (ex.: só a última semana) soma ao mês em vez de apagar o resto; o mesmo lead anexado
        // de novo só é atualizado. Telefone e e-mail NÃO entram nas linhas (a Prospecção sincroniza
        // pela nuvem, legível por qualquer um) — vão pra contatosProspeccao, só neste navegador.
        const escapeHtmlLite = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        function applyProspeccaoLeadsCrm(linhas) {
            const col = (obj, ...nomes) => {
                const chaves = Object.keys(obj);
                for (const alvo of nomes) {
                    const k = chaves.find(c => stripDiacritics(c).toLowerCase().replace(/\s+/g, ' ').trim() === alvo);
                    if (k !== undefined) return obj[k];
                }
                for (const alvo of nomes) {
                    const k = chaves.find(c => stripDiacritics(c).toLowerCase().includes(alvo));
                    if (k !== undefined) return obj[k];
                }
                return '';
            };
            const convertidas = {};
            const contatosNovos = {};
            const naoReconhecidos = new Set();
            let semData = 0, semCorretor = 0;
            (linhas || []).forEach(l => {
                const oport = String(col(l, 'nome da oportunidade') || '').trim();
                const d = dataLeadCrm(col(l, 'data de criacao'));
                if (!oport && !d) return; // linha vazia/rodapé
                if (!d) { semData++; return; }
                const mOp = /^(OP-\d+)\s*-?\s*(?:Cliente:\s*)?(.*)$/i.exec(oport);
                const id = mOp ? mOp[1].toUpperCase() : oport;
                const cliente = (mOp ? mOp[2] : oport).trim();
                const brutoCorretor = String(col(l, 'nome do corretor') || '').trim();
                const map = mapearCorretorCrm(brutoCorretor);
                if (!brutoCorretor) semCorretor++;
                else if (!map.reconhecido) naoReconhecidos.add(map.nome);
                const tel = String(col(l, 'telefone principal', 'telefone') || '').trim();
                const email = String(col(l, 'email principal', 'e-mail', 'email') || '').trim();
                if (tel || email) contatosNovos[id] = { tel, email };
                convertidas[id] = {
                    'ID': id,
                    'Cliente': cliente,
                    'Corretor': map.nome,
                    'Equipe': '',
                    'Situação': String(col(l, 'fases da oportunidade', 'fase da oportunidade', 'status da oportunidade') || '').trim(),
                    'Cadastro': `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`,
                    'Mês Comercial': mesComercialDaDataProspeccao(d),
                    'Origem': String(col(l, 'origem da conta') || '').trim(),
                    'Ranking': String(col(l, 'ranking') || '').trim(),
                    'Empreendimento': String(col(l, 'emp. de interesse') || '').trim(),
                    'Gerente CRM': String(col(l, 'gerente de vendas') || '').trim(),
                    'Tag': String(col(l, 'tag bolsao', 'tag') || '').trim()
                };
            });
            const novas = Object.values(convertidas);
            if (!novas.length) {
                showToast('Nenhum lead encontrado — confira se é o relatório com "Nome do corretor" e "Data de criação".', true);
                return false;
            }
            const contFase = {};
            novas.forEach(r => { const f = r['Situação'] || 'Sem fase'; contFase[f] = (contFase[f] || 0) + 1; });
            const extraHtml = Object.keys(contFase).length && !(Object.keys(contFase).length === 1 && contFase['Sem fase'])
                ? `<p class="mt-1 text-slate-300"><b>Fases:</b> ${Object.keys(contFase).sort().map(f => `${escapeHtmlLite(f)} · ${contFase[f]}`).join(' &nbsp;|&nbsp; ')}</p>`
                : `<p class="mt-1 text-amber-300"><i class="fa-solid fa-triangle-exclamation mr-1"></i>Esse Excel não tem a coluna "FASES DA OPORTUNIDADE" — os leads entraram sem fase.</p>`;
            return gravarLeadsProspeccao(novas, contatosNovos, { fonte: 'Salesforce (Excel)', semCorretor, semData, naoReconhecidos, extraHtml });
        }

        // ===== LEADS DO C2S (Excel exportado do C2S, 08/11/2026) =====
        // Reconhecido pelas colunas "Usuário responsável atual" + "Status do lead" + "Criado em".
        // ID vira "C2S-96979992", Origem "C2S", Corretor = usuário responsável atual (ligado ao nome
        // do BI), Situação = Status do lead (+ motivo quando Arquivado), Empreendimento = título do
        // imóvel ("[MCMV] Fortaleza" → "MCMV Fortaleza"). Lead cujo telefone já está no Salesforce
        // ou no DV On não entra de novo (mesma régua do DV On), pra não contar 2x.
        const chaveColuna = c => stripDiacritics(String(c)).toLowerCase().replace(/\s+/g, ' ').trim();
        function ehExcelC2S(linhas) {
            const cols = new Set(Object.keys((linhas || [])[0] || {}).map(chaveColuna));
            return cols.has('usuario responsavel atual') && cols.has('status do lead') && cols.has('criado em');
        }
        const fimTelefone = n => String(n || '').replace(/\D/g, '').slice(-8);
        function telefonesJaImportados(prefixos) {
            return new Set(Object.keys(contatosProspeccao)
                .filter(id => prefixos.some(p => p.test(id)))
                .map(id => fimTelefone(contatosProspeccao[id] && contatosProspeccao[id].tel))
                .filter(x => x.length === 8));
        }
        function applyProspeccaoLeadsC2S(linhas) {
            const col = (obj, nome) => { const k = Object.keys(obj).find(c => chaveColuna(c) === nome); return k === undefined ? '' : obj[k]; };
            const telsOutros = telefonesJaImportados([/^OP-/i, /^DV-/i]);
            const novas = [], contatosNovos = {}, naoReconhecidos = new Set(), duplicados = [];
            let semData = 0, semCorretor = 0;
            const contStatus = {};
            (linhas || []).forEach(l => {
                const idBruto = String(col(l, 'id') || '').trim();
                const cliente = String(col(l, 'nome do cliente') || '').trim();
                if (!idBruto && !cliente) return; // linha vazia/rodapé
                const d = dataLeadCrm(col(l, 'criado em'));
                if (!d) { semData++; return; }
                const tel = String(col(l, 'telefone formatado') || '').trim() || formatarTelefoneBr(col(l, 'telefone do cliente'));
                if (tel && telsOutros.has(fimTelefone(tel))) { duplicados.push(cliente); return; }
                const bruto = String(col(l, 'usuario responsavel atual') || '').trim();
                const map = mapearCorretorCrm(bruto);
                if (!bruto) semCorretor++;
                else if (!map.reconhecido) naoReconhecidos.add(map.nome);
                const status = String(col(l, 'status do lead') || '').trim();
                const motivo = String(col(l, 'motivo de arquivamento') || '').trim();
                const situacao = motivo && /arquiv/i.test(status) ? `${status} · ${motivo}` : status;
                contStatus[situacao || 'Sem status'] = (contStatus[situacao || 'Sem status'] || 0) + 1;
                const id = 'C2S-' + (idBruto || cliente);
                const email = String(col(l, 'email do cliente') || '').trim();
                if (tel || email) contatosNovos[id] = { tel, email };
                novas.push({
                    'ID': id,
                    'Cliente': cliente,
                    'Corretor': map.nome,
                    'Equipe': '',
                    'Situação': situacao,
                    'Cadastro': `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`,
                    'Mês Comercial': mesComercialDaDataProspeccao(d),
                    'Origem': 'C2S',
                    'Ranking': '',
                    'Empreendimento': String(col(l, 'titulo do imovel') || '').replace(/[\[\]]/g, '').replace(/\s+-\s+/g, ' ').replace(/\s+/g, ' ').trim(),
                    'Gerente CRM': String(col(l, 'nome da hierarquia') || '').trim(),
                    'Tag': String(col(l, 'fonte do lead') || '').trim()
                });
            });
            if (!novas.length) {
                showToast(duplicados.length ? `Todos os ${duplicados.length} leads do C2S já estão no Salesforce/DV On.` : 'Nenhum lead com "Criado em" válido nesse Excel do C2S.', !duplicados.length);
                return false;
            }
            const extraHtml = `<p class="mt-1 text-slate-300"><b>Status:</b> ${Object.keys(contStatus).sort().map(f => `${escapeHtmlLite(f)} · ${contStatus[f]}`).join(' &nbsp;|&nbsp; ')}</p>`
                + (duplicados.length ? `<p class="mt-1 text-sky-300"><i class="fa-solid fa-clone"></i> ${duplicados.length} lead(s) do C2S já estavam no Salesforce/DV On (mesmo telefone) e não foram contados de novo.</p>` : '');
            return gravarLeadsProspeccao(novas, contatosNovos, { fonte: 'C2S (Excel)', semCorretor, semData, naoReconhecidos, extraHtml });
        }

        // ===== LEADS DO DV ON (PDF "Print_leads - Lead Manager", 31/10/2026) =====
        // Tabela: ID do Lead (22.299) | Status (Em Atendimento/Concluído/Pendente) | Nome | Número |
        // Atendentes (já no nome do BI: "Linda Inez") | Filas ("Fila Viva Vida Maracanã - Fulano") |
        // Criado (31/10/2026, 03:55). O texto do PDF vem "corrido" (o status sai duplicado:
        // "Em AtendimentoEm Atendimento"), então cada lead é achado por regex no texto inteiro.
        // ID vira "DV-22299", Origem "DV On", Fila vira Empreendimento. Lead do DV On cujo telefone
        // já está num lead do Excel do CRM (o CRM também registra leads "DV ON") NÃO entra de novo,
        // pra não contar 2x — a checagem usa os contatos guardados neste navegador.
        // Texto copiado da tabela do DV On (colunas separadas por TAB): ID | Status | Nome | Número |
        // Atendentes | Filas | Criado | Atualizado.
        function parseLeadsDvOnTabela(texto) {
            const leads = [];
            String(texto || '').split(/\r?\n/).forEach(linha => {
                const c = linha.split('\t').map(x => x.trim());
                if (c.length < 7 || !/^\d{1,3}(\.\d{3})*$/.test(c[0])) return;
                const dt = /(\d{2}\/\d{2}\/\d{4}),?\s*(\d{1,2}:\d{2})?/.exec(c[6]);
                if (!dt) return;
                const fila = c[5] || '';
                leads.push({ id: c[0].replace(/\./g, ''), status: c[1], nome: c[2], numero: c[3].replace(/\D/g, ''), atendente: c[4],
                    empreendimento: fila.replace(/^Fila\s*/, '').replace(/\s+-\s+.*$/, '').trim(), data: dt[1], hora: dt[2] || '' });
            });
            return leads;
        }
        function parseLeadsDvOnTexto(texto) {
            if (/\t/.test(String(texto || ''))) { const tab = parseLeadsDvOnTabela(texto); if (tab.length) return tab; }
            const t = String(texto || '').replace(/\s+/g, ' ');
            // Status sai duplicado no PDF ("Em AtendimentoEm Atendimento"), mas não no texto copiado.
            const re = /(\d{2}\.\d{3})\s+([A-Za-zÀ-ÿ]+(?: [A-Za-zÀ-ÿ]+)?)\s*(?:\2)?\s+(.*?)\s+(\d{8,})\s+(.*?)\s*(\d{2}\/\d{2}\/\d{4}),?\s*(\d{1,2}:\d{2})/g;
            const leads = [];
            let m;
            while ((m = re.exec(t))) {
                const meio = m[5].trim();
                const iFila = meio.search(/(^|\s)Fila(\s|$)/);
                const atendente = (iFila >= 0 ? meio.slice(0, iFila) : meio).trim();
                const fila = iFila >= 0 ? meio.slice(iFila).trim() : '';
                const emp = fila.replace(/^Fila\s*/, '').replace(/\s+-\s+.*$/, '').trim();
                leads.push({ id: m[1].replace('.', ''), status: m[2].trim(), nome: m[3].trim(), numero: m[4], atendente, empreendimento: emp, data: m[6], hora: m[7] });
            }
            return leads;
        }
        function formatarTelefoneBr(digitos) {
            let d = String(digitos || '').replace(/\D/g, '');
            if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
            if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
            if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
            return String(digitos || '');
        }
        function applyProspeccaoLeadsDvOn(texto) {
            const leads = parseLeadsDvOnTexto(texto);
            if (!leads.length && String(texto || '').replace(/\s/g, '').length < 50) {
                // PDF "foto": salvo pelo botão PDF do Mac (Quartz) em vez do destino "Salvar como PDF"
                // do Chrome — vira imagem, sem texto pra ler.
                showToast('Esse PDF é só imagem (sem texto). No DV On, aperte Ctrl/Cmd+P e escolha o destino "Salvar como PDF" do Chrome — não use o botão "PDF" do Mac.', true);
                return false;
            }
            if (!leads.length) {
                showToast('Não encontrei leads nesse PDF — é o relatório "Print_leads" do DV On?', true);
                return false;
            }
            // Telefones (últimos 8 dígitos) dos leads do CRM já guardados neste navegador.
            const fimTel = n => String(n || '').replace(/\D/g, '').slice(-8);
            const telsCrm = telefonesJaImportados([/^OP-/i, /^C2S-/i]);
            const novas = [], contatosNovos = {}, naoReconhecidos = new Set(), duplicadosCrm = [];
            let semCorretor = 0;
            leads.forEach(l => {
                const d = dataLeadCrm(l.data);
                if (!d) return;
                if (telsCrm.has(fimTel(l.numero))) { duplicadosCrm.push(l.nome); return; }
                const map = mapearCorretorCrm(l.atendente);
                if (!l.atendente) semCorretor++;
                else if (!map.reconhecido) naoReconhecidos.add(map.nome);
                const id = 'DV-' + l.id;
                novas.push({
                    'ID': id,
                    'Cliente': l.nome,
                    'Corretor': map.nome,
                    'Equipe': '',
                    'Situação': l.status,
                    'Cadastro': `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`,
                    'Mês Comercial': mesComercialDaDataProspeccao(d),
                    'Origem': 'DV On',
                    'Ranking': '',
                    'Empreendimento': l.empreendimento,
                    'Gerente CRM': '',
                    'Tag': ''
                });
                contatosNovos[id] = { tel: formatarTelefoneBr(l.numero), email: '' };
            });
            if (!novas.length) {
                showToast(duplicadosCrm.length ? `Todos os ${duplicadosCrm.length} leads do PDF já estão no Salesforce.` : 'Nenhum lead com data válida no PDF.', !duplicadosCrm.length);
                return false;
            }
            const extraHtml = duplicadosCrm.length
                ? `<p class="mt-1 text-sky-300"><i class="fa-solid fa-clone"></i> ${duplicadosCrm.length} lead(s) do DV On já estavam no Salesforce/C2S (mesmo telefone) e não foram contados de novo.</p>`
                : '';
            return gravarLeadsProspeccao(novas, contatosNovos, { fonte: 'DV On', semCorretor, naoReconhecidos, extraHtml });
        }

        function importarDvOnColado() {
            const el = document.getElementById('dvonColarTexto');
            const texto = el ? el.value : '';
            if (!texto.trim()) { showToast('Cole a lista de leads do DV On primeiro.', true); return; }
            if (applyProspeccaoLeadsDvOn(texto) !== false && el) el.value = '';
        }

        // pdf.js só é baixado quando alguém anexa um PDF.
        let pdfJsPromise = null;
        function carregarPdfJs() {
            if (window.pdfjsLib) return Promise.resolve();
            if (!pdfJsPromise) {
                pdfJsPromise = new Promise((resolve, reject) => {
                    const s = document.createElement('script');
                    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
                    s.onload = () => {
                        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
                        resolve();
                    };
                    s.onerror = () => { pdfJsPromise = null; reject(); };
                    document.head.appendChild(s);
                });
            }
            return pdfJsPromise;
        }
        async function textoDoPdf(arrayBuffer) {
            await carregarPdfJs();
            const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;
            let texto = '';
            for (let p = 1; p <= pdf.numPages; p++) {
                const conteudo = await (await pdf.getPage(p)).getTextContent();
                // O pdf.js devolve as palavras em pedaços ("E m A t e n di m e nto"): junta pela
                // posição — mesmo trecho de linha e colado no anterior = mesma palavra; vão > ~1/4
                // da altura da fonte ou mudança de linha = espaço.
                let ant = null;
                conteudo.items.forEach(it => {
                    if (!it.str) { if (it.hasEOL) { texto += ' '; ant = null; } return; }
                    const x = it.transform[4], y = it.transform[5], h = Math.abs(it.transform[3]) || 10;
                    if (ant && Math.abs(y - ant.y) < h * 0.5 && x - ant.fim < h * 0.25) texto += it.str;
                    else texto += ' ' + it.str;
                    ant = { y, fim: x + (it.width || 0) };
                    if (it.hasEOL) { texto += ' '; ant = null; }
                });
            }
            return texto;
        }

        // Grava leads já convertidos pro formato da Prospecção (CRM ou DV On): JUNTA com o que já
        // estava carregado nesses meses pelo ID (o arquivo novo prevalece), guarda os contatos só
        // neste navegador e mostra o resumo na janela de Prospecção.
        function gravarLeadsProspeccao(novas, contatosNovos, info) {
            info = info || {};
            const meses = new Set(novas.map(r => normalizeProspeccaoMes(r['Mês Comercial'])));
            const porId = {};
            let atualizados = 0;
            meses.forEach(mes => {
                ((prospeccaoPorMes[mes] && prospeccaoPorMes[mes].rows) || []).forEach(r => {
                    const c = Object.assign({}, r);
                    if (c._CadastroOriginal) c['Cadastro'] = c._CadastroOriginal;
                    delete c._MesComercialNorm; delete c._CadastroOriginal;
                    porId[c.ID || ('sem-id-' + Object.keys(porId).length)] = c;
                });
            });
            novas.forEach(r => { if (porId[r.ID]) atualizados++; porId[r.ID] = r; });
            Object.assign(contatosProspeccao, contatosNovos);
            saveLocalSetting(`${appId}-prospeccao-contatos`, JSON.stringify(contatosProspeccao));
            enviarContatosNuvem(contatosNovos); // só envia com login de diretor + regra fechada
            // Colunas = união de todas as linhas (o Papa.unparse usaria só as da 1ª linha e perderia
            // colunas novas, ex.: "Tag", quando a 1ª linha é um lead antigo).
            const todasLinhas = Object.values(porId);
            const campos = [...new Set(todasLinhas.flatMap(r => Object.keys(r)))];
            const ok = applyProspeccaoCsvText(Papa.unparse({ fields: campos, data: todasLinhas.map(r => campos.map(c => r[c] == null ? '' : r[c])) }));
            const resumo = document.getElementById('prospeccaoImportResumo');
            if (ok && resumo) {
                const escR = n => String(n).replace(/[&<>"']/g, ch => '&#' + ch.charCodeAt(0) + ';');
                const itens = (info.fonte ? `<b class="text-slate-200">${escR(info.fonte)}:</b> ` : '') + [
                    `<b class="text-emerald-300">${novas.length - atualizados}</b> leads novos`,
                    atualizados ? `<b class="text-sky-300">${atualizados}</b> já existiam (atualizados)` : '',
                    info.semCorretor ? `<b class="text-amber-300">${info.semCorretor}</b> sem corretor → ficaram com Sadraque Ribeiro` : '',
                    info.semData ? `<b class="text-rose-300">${info.semData}</b> sem data de criação (ignorados)` : ''
                ].filter(Boolean).join(' · ');
                const nr = [...(info.naoReconhecidos || [])];
                resumo.innerHTML = `<p>${itens}</p>` + (info.extraHtml || '') + (nr.length
                    ? `<p class="mt-1 text-amber-300"><i class="fa-solid fa-triangle-exclamation"></i> Nomes não encontrados no BI (entraram como estão): ${nr.map(escR).join(', ')}</p>`
                    : `<p class="mt-1 text-emerald-400"><i class="fa-solid fa-check"></i> Todos os corretores foram reconhecidos.</p>`);
                resumo.classList.remove('hidden');
            }
            return ok;
        }

        // Remove só o mês clicado — os outros meses carregados continuam intactos.
        function removeProspeccaoMes(mes) {
            delete prospeccaoPorMes[mes];
            rebuildProspeccaoDataset();
            saveProspeccaoLocal();
            apagarProspeccaoNuvem(mes);
            applyFilters();
            renderProspeccaoMesesList();
            showToast(`Prospecção de ${mes} removida.`);
        }

        function renderProspeccaoMesesList() {
            const el = document.getElementById('prospeccaoMesesList');
            if (!el) return;
            const meses = Object.keys(prospeccaoPorMes).sort((a, b) => {
                const anoA = getMesAno(a) || 0, anoB = getMesAno(b) || 0;
                if (anoA !== anoB) return anoB - anoA;
                return (MESES_IDX[normalizeMes(b)] || 0) - (MESES_IDX[normalizeMes(a)] || 0);
            });
            if (meses.length === 0) {
                el.innerHTML = `<p class="text-xs text-slate-500 text-center py-3">Nenhum mês carregado ainda.</p>`;
                return;
            }
            el.innerHTML = meses.map(mes => {
                const m = prospeccaoPorMes[mes];
                const dataUpload = new Date(m.uploadedAt);
                const dataStr = `${String(dataUpload.getDate()).padStart(2, '0')}/${String(dataUpload.getMonth() + 1).padStart(2, '0')} às ${String(dataUpload.getHours()).padStart(2, '0')}:${String(dataUpload.getMinutes()).padStart(2, '0')}`;
                const mesEsc = mes.replace(/'/g, "\\'");
                return `
                    <div class="flex items-center justify-between gap-2 bg-slate-950/40 rounded-lg px-3 py-2 border border-slate-800/60">
                        <div class="min-w-0">
                            <p class="text-xs font-bold text-slate-200">${mes}</p>
                            <p class="text-[10px] text-slate-500">${m.rows.length} leads · carregado em ${dataStr}</p>
                        </div>
                        <button onclick="removeProspeccaoMes('${mesEsc}')" title="Remover ${mes}" class="shrink-0 px-2.5 py-1.5 bg-slate-800 hover:bg-rose-600/20 hover:text-rose-400 text-slate-300 rounded-lg text-[10px] font-bold border border-slate-700 transition">
                            <i class="fa-solid fa-trash"></i>
                        </button>
                    </div>`;
            }).join('');
        }

        // Quando a linha está Aprovada mas a planilha não tem Mês/Data de Aprovação preenchida
        // (falha de digitação), cai pra Mês/Data de CADASTRO como respaldo — pra não "perder" uma
        // aprovação real da contagem só porque a coluna de aprovação ficou em branco.
        function mesAprovacaoEfetivo(row) {
            return (row['Mês Aprovação'] || row['Data Aprovação']) ? row['Mês Aprovação'] : row['Mês Cadastro'];
        }
        function dataAprovacaoEfetiva(row) {
            return (row['Mês Aprovação'] || row['Data Aprovação']) ? row['Data Aprovação'] : row['Data Cadastro'];
        }
        // Aprovado E bate com o período de referência — usando Mês/Data Aprovação quando existir,
        // senão o respaldo de Cadastro acima.
        function isAprovadoNoPeriodo(row, refDate) {
            if (!isAprovado(row['Situação - Analise'])) return false;
            return (row['Mês Aprovação'] || row['Data Aprovação'])
                ? metricMatchesRef(row, 'Mês Aprovação', 'Data Aprovação', refDate)
                : metricMatchesRef(row, 'Mês Cadastro', 'Data Cadastro', refDate);
        }

        // GERAL ("informadas" no sentido amplo) = TODAS as vendas ganhas no mês,
        // menos Cancelado / Em Análise. É a "base completa" (funil/conversões usam esta).
        function isVendaGanhaReal(row) {
            if (!isGanho(row)) return false;
            const s = row['Situação - Ganho'] || '';
            return !s.includes('Cancelado') && !s.includes('Em Análise');
        }
        // VENDA FINALIZADA = base geral, EXCETO o status "Venda Informada".
        // (Acompanhar, Filtragem, Venda Gerada, Emitir NF, Faturada, Recebido... TODOS contam.)
        function isVendaFinalizada(row) {
            return isVendaGanhaReal(row) && !(row['Situação - Ganho'] || '').includes('Venda Informada');
        }
        // Predicado sensível ao TOGGLE (Gerais x Finalizadas). Usado em cartões,
        // rankings e destaques. Funil e conversões NÃO usam isto (ficam sempre na base geral).
        function isVendaModo(row) {
            return vendasMode === 'finalizadas' ? isVendaFinalizada(row) : isVendaGanhaReal(row);
        }

        // Retorna VGV numérico de uma linha
        function getVGV(row) {
            return getMoneyField(row, 'VGV');
        }
        // Parser genérico de colunas em Reais ("R$ 1.234,56" -> 1234.56). Usado p/ VGV e comissão.
        function getMoneyField(row, col) {
            const v = row[col];
            if (!v) return 0;
            if (typeof v === 'number') return v;
            return parseFloat(String(v).replace(/R\$\s?/,'').replace(/\./g,'').replace(',','.').trim()) || 0;
        }

        // Formata em Reais EXATO: R$ 1.234.567,89
        function formatBRL(v) {
            return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v || 0);
        }

        function parseDate(dateStr) {
            if (!dateStr) return null;
            const parts = dateStr.split('/');
            if (parts.length === 3) {
                return new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]));
            }
            // Formato ISO (ex.: a Agenda de Visitas exporta "2026-06-05", às vezes com hora
            // junto). Constrói com componentes locais em vez de `new Date("2026-06-05")` puro —
            // esse construtor trata "yyyy-mm-dd" como UTC meia-noite, o que em fuso negativo
            // (Brasil) volta um dia quando lido com .getDate()/.getMonth() (getters locais).
            const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
            if (isoMatch) {
                return new Date(parseInt(isoMatch[1]), parseInt(isoMatch[2]) - 1, parseInt(isoMatch[3]));
            }
            const parsed = new Date(dateStr);
            return isNaN(parsed.getTime()) ? null : parsed;
        }

        // Dashboard e Calendário agora ficam na MESMA página (calendário inline).
        // O link no topo apenas rola até a seção e destaca o ativo.
        // Enquanto a view "rankings" estiver ativa, guarda se a sidebar estava visível antes
        // (pra devolver o estado exatamente como o usuário deixou ao sair, e não forçar ela a
        // aparecer se ele já tinha escondido manualmente).
        let rankingsViewSidebarWasVisible = null;

        // ===================== TELA (MODO TV) =====================
        // Visão de exibição pra monitor/TV da equipe: tudo numa tela só, sem rolagem, fonte grande.
        //   1. FUNIL DO MÊS   — as 6 etapas com meta, % e ritmo (mesmos números do Funil de Vendas)
        //   2. FEITO HOJE     — as 6 etapas só de hoje (mesma conta da faixa "Hoje" do funil)
        //   3. CORRETORES     — docs de hoje, dias sem subir doc, ranking do mês (análises/
        //                       aprovações/vendas) e IPC, tudo numa linha por corretor
        // Não calcula nada novo: só reaproveita kpiValues, metasMensais, funnelHojeRowsCache,
        // metricMatchesRef/isAprovadoNoPeriodo/isVendaModo e calcularIPC — se um número está aqui,
        // é o mesmo do painel. Roster = equipe ATUAL (getActiveCorretores), como Mapa de Calor e IPC.
        // Re-renderiza a cada applyFilters (auto-refresh de 15s mantém a TV viva).
        function renderTela() {
            const root = document.getElementById('telaRoot');
            if (!root) return;
            if (!Array.isArray(dataset) || !dataset.length) {
                root.innerHTML = `<div class="flex-1 flex items-center justify-center text-slate-500 text-2xl">Carregando dados…</div>`;
                return;
            }
            const hoje = isMockDataActive ? new Date(2026, 5, 9) : new Date();
            hoje.setHours(0, 0, 0, 0);
            const refDate = currentRefDate || hoje;
            const janela = getJanelaMesComercial('analises');

            // ---------- 1. FUNIL DO MÊS ----------
            const idealPorDiaUtil = (meta, jan) => jan.diasUteisNoMes > 0 ? meta * jan.diaUtilHoje / jan.diasUteisNoMes : 0;
            const etapas = [
                { key: 'prospeccao',   label: 'Prospecção',   icon: 'fa-bullhorn',            cor: 'pink',   real: kpiValues.prospeccao || 0,   meta: metasMensais.prospeccao || 0,   jan: getJanelaMesComercial('prospeccao') },
                { key: 'agendamentos', label: 'Agendamentos', icon: 'fa-calendar-check',      cor: 'violet', real: kpiValues.agendamentos || 0, meta: metasMensais.agendamentos || 0, jan: getJanelaMesComercial('agendamentos') },
                { key: 'compareceu',   label: 'Compareceu',   icon: 'fa-door-open',           cor: 'cyan',   real: kpiValues.compareceu || 0,   meta: metasMensais.compareceu || 0,   jan: getJanelaMesComercial('compareceu') },
                { key: 'analises',     label: 'Análises',     icon: 'fa-file-invoice-dollar', cor: 'sky',    real: kpiValues.analyses || 0,     meta: metasMensais.analises || 0,     jan: janela },
                { key: 'aprovacoes',   label: 'Aprovações',   icon: 'fa-circle-check',        cor: 'amber',  real: kpiValues.approvals || 0,    meta: metasMensais.aprovacoes || 0,   jan: getJanelaMesComercial('aprovacoes') },
                { key: 'vendas',       label: 'Vendas',       icon: 'fa-house-circle-check',  cor: 'emerald', real: kpiValues.salesView ?? kpiValues.sales ?? 0, meta: metasMensais.vendas || 0, jan: getJanelaMesComercial('vendas') }
            ];
            // Funil VISUAL — o MESMO desenho do Painel (buildFunilSVG: bandas afuniladas em SVG),
            // nos 2 ramos do funil da AUDAZ: Documentação (Prospecção → Análises → Aprovações →
            // Vendas) e Agendamento & Visita (Prospecção → Agendamento → Visita → Vendas). Os SVGs
            // são preenchidos DEPOIS do innerHTML (buildFunilSVG procura o <svg> no DOM).
            const E = {}; etapas.forEach(e => { E[e.key] = e; });
            const pct = (a, b) => b > 0 ? (a / b) * 100 : 0;
            const metaConvTela = (ma, ms) => ma > 0 ? (ms / ma) * 100 : 0;
            const banda = (key, label, color, convReal, convMeta) => ({
                metrica: key, label, color, realizado: E[key].real, meta: Math.round(E[key].meta),
                ideal: Math.round(idealPorDiaUtil(E[key].meta, E[key].jan)), convReal, convMeta
            });
            const telaEtapasDoc = [
                banda('prospeccao', 'Prospecção', 'pink',    pct(E.analises.real, E.prospeccao.real),   metaConvTela(E.prospeccao.meta, E.analises.meta)),
                banda('analises',   'Análises',   'blue',    pct(E.aprovacoes.real, E.analises.real),   metaConvTela(E.analises.meta, E.aprovacoes.meta)),
                banda('aprovacoes', 'Aprovações', 'amber',   pct(E.vendas.real, E.aprovacoes.real),     metaConvTela(E.aprovacoes.meta, E.vendas.meta)),
                banda('vendas',     'Vendas',     'emerald', null, null)
            ];
            const telaEtapasAg = [
                banda('prospeccao',   'Prospecção',  'pink',    pct(E.agendamentos.real, E.prospeccao.real), metaConvTela(E.prospeccao.meta, E.agendamentos.meta)),
                banda('agendamentos', 'Agendamento', 'violet',  pct(E.compareceu.real, E.agendamentos.real), metaConvTela(E.agendamentos.meta, E.compareceu.meta)),
                banda('compareceu',   'Visita',      'cyan',    pct(E.vendas.real, E.compareceu.real),       metaConvTela(E.compareceu.meta, E.vendas.meta)),
                banda('vendas',       'Vendas',      'emerald', null, null)
            ];
            // Faixa "real / meta · ritmo" embaixo de cada funil — 1 célula por etapa.
            const CORES_TXT = { pink: 'text-pink-400', blue: 'text-sky-400', amber: 'text-amber-400', emerald: 'text-emerald-400', violet: 'text-violet-400', cyan: 'text-cyan-400' };
            const stripMeta = bands => `<div class="grid grid-cols-4 gap-1.5 mt-1">` + bands.map(bd => {
                const ritmo = bd.ideal > 0 ? bd.realizado / bd.ideal : (bd.realizado > 0 ? 1 : 0);
                const corR = ritmo >= 1 ? 'text-emerald-400' : (ritmo >= 0.8 ? 'text-amber-400' : 'text-rose-400');
                return `<div class="rounded-lg bg-slate-950/50 border border-slate-800/60 px-2 py-1 text-center">
                    <p class="text-[9px] font-bold uppercase tracking-wider ${CORES_TXT[bd.color] || 'text-slate-400'}">${bd.label}</p>
                    <p class="text-sm font-black text-white tabular-nums leading-tight">${bd.realizado}<span class="text-[10px] text-slate-500 font-semibold"> / ${bd.meta}</span></p>
                    <p class="text-[10px] font-bold tabular-nums ${corR}">${bd.meta > 0 ? Math.round(pct(bd.realizado, bd.meta)) : 0}% <span class="text-slate-600 font-semibold">· ideal ${bd.ideal}</span></p>
                </div>`;
            }).join('') + `</div>`;
            // Conversões entre etapas numa linha horizontal embaixo do funil (3 células).
            const stripConv = bands => `<div class="grid grid-cols-3 gap-1.5 mt-1.5">` + bands.slice(0, 3).map((bd, i) => {
                const prox = bands[i + 1].label;
                const up = (bd.convReal - bd.convMeta) >= 0;
                return `<div class="text-center rounded-lg bg-slate-950/40 px-1 py-1">
                    <p class="text-lg font-black tabular-nums leading-tight ${up ? 'text-emerald-400' : 'text-rose-400'}">${bd.convReal.toFixed(1)}%</p>
                    <p class="text-[9px] text-slate-500 font-semibold whitespace-nowrap">${bd.label} → ${prox}</p>
                </div>`;
            }).join('') + `</div>`;
            const funilHtml = `
                <div class="grid grid-cols-2 gap-5">
                    <div>
                        <p class="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-1"><i class="fa-solid fa-file-invoice-dollar text-sky-400 mr-1"></i>Documentação</p>
                        <svg id="telaFunilDoc" viewBox="0 0 400 208" class="w-full block"></svg>
                        ${stripConv(telaEtapasDoc)}
                        ${stripMeta(telaEtapasDoc)}
                    </div>
                    <div>
                        <p class="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-1"><i class="fa-solid fa-calendar-check text-violet-400 mr-1"></i>Agendamento &amp; Visita</p>
                        <svg id="telaFunilAg" viewBox="0 0 400 208" class="w-full block"></svg>
                        ${stripConv(telaEtapasAg)}
                        ${stripMeta(telaEtapasAg)}
                    </div>
                </div>`;

            // ---------- 2. FEITO HOJE ----------
            // Garante que a conta de "hoje" está fresca (a mesma da faixa do funil).
            if (typeof renderFunnelHojeStrip === 'function') renderFunnelHojeStrip();
            const hojeC = funnelHojeRowsCache || {};
            const hojeTiles = etapas.map(e => {
                const v = (hojeC[e.key] || []).length;
                return `
                <div class="rounded-2xl border ${v > 0 ? `border-${e.cor}-500/40 bg-${e.cor}-500/10` : 'border-slate-800 bg-slate-950/40'} p-2 flex flex-col items-center justify-center text-center">
                    <span class="text-4xl font-black tabular-nums leading-none ${v > 0 ? `text-${e.cor}-300` : 'text-slate-600'}">${v}</span>
                    <span class="mt-2 text-[11px] font-bold uppercase tracking-wider ${v > 0 ? `text-${e.cor}-400` : 'text-slate-500'}"><i class="fa-solid ${e.icon} mr-1"></i>${e.label}</span>
                </div>`;
            }).join('');

            // ---------- 3. CORRETORES ----------
            const ipc = calcularIPC(refDate);
            const ativos = getActiveCorretores();
            const porCorretor = {};
            ativos.forEach(n => { porCorretor[n] = { nome: n, docsHoje: 0, ultimaDoc: null, analises: 0, aprovacoes: 0, vendas: 0 }; });
            // Docs de hoje e última doc: TODA a base (não só o mês), igual ao Mapa de Calor — o
            // "dias sem subir doc" tem que enxergar a última análise de verdade, mesmo do mês passado.
            dataset.forEach(row => {
                const c = porCorretor[row.Corretor];
                if (!c) return;
                const d = parseDate(row['Data Cadastro']);
                if (d) {
                    d.setHours(0, 0, 0, 0);
                    if (d.getTime() === hoje.getTime()) c.docsHoje++;
                    if (d <= hoje && (!c.ultimaDoc || d > c.ultimaDoc)) c.ultimaDoc = d;
                }
            });
            // Ranking do mês: mesmas regras do Ranking Geral (cada métrica pela SUA coluna de mês).
            filteredDataset.forEach(row => {
                const c = porCorretor[row.Corretor];
                if (!c) return;
                if (metricMatchesRef(row, 'Mês Cadastro', 'Data Cadastro', refDate)) c.analises++;
                if (isAprovadoNoPeriodo(row, refDate)) c.aprovacoes++;
                if (isVendaModo(row) && metricMatchesRef(row, 'Mês Ganho', 'Data Ganho', refDate)) c.vendas++;
            });
            const lista = Object.values(porCorretor).map(c => {
                c.diasSemDoc = c.ultimaDoc ? Math.round((hoje - c.ultimaDoc) / 86400000) : null;
                c.ipc = ipc.porCorretor[c.nome] ? ipc.porCorretor[c.nome].ipc : 0;
                c.vendas3m = ipc.porCorretor[c.nome] ? ipc.porCorretor[c.nome].vendas3m : 0;
                return c;
            }).sort((a, b) => (b.analises - a.analises) || (b.vendas - a.vendas) || (b.aprovacoes - a.aprovacoes) || a.nome.localeCompare(b.nome));

            const corDias = d => d === null ? 'text-slate-600' : (d <= 1 ? 'text-emerald-400' : (d <= 3 ? 'text-amber-400' : 'text-rose-400'));
            const txtDias = d => d === null ? 'nunca' : (d === 0 ? 'hoje' : (d === 1 ? '1 dia' : `${d} dias`));
            const medalha = i => i === 0 ? '🥇' : (i === 1 ? '🥈' : (i === 2 ? '🥉' : `${i + 1}º`));
            const linhas = lista.map((c, i) => `
                <tr class="border-b border-slate-800/40 ${i % 2 ? 'bg-slate-950/30' : ''}">
                    <td class="py-1.5 pl-3 text-lg font-black text-slate-500 w-14">${medalha(i)}</td>
                    <td class="py-1.5 whitespace-nowrap">
                        <div class="flex items-center gap-2.5">
                            ${corretorAvatarInner(c.nome, 'w-9 h-9', 'text-xs', 'shrink-0 ring-2 ring-slate-800')}
                            <span class="text-lg font-bold text-slate-100">${c.nome}</span>
                        </div>
                    </td>
                    <td class="py-1.5 text-center">
                        <span class="inline-block min-w-[3rem] px-2 py-0.5 rounded-lg text-xl font-black tabular-nums ${c.docsHoje > 0 ? 'bg-sky-500/15 text-sky-300' : 'text-slate-600'}">${c.docsHoje}</span>
                    </td>
                    <td class="py-1.5 text-center text-lg font-extrabold tabular-nums ${corDias(c.diasSemDoc)}">${txtDias(c.diasSemDoc)}</td>
                    <td class="py-1.5 text-center text-xl font-black text-sky-400 tabular-nums">${c.analises}</td>
                    <td class="py-1.5 text-center text-xl font-black text-amber-400 tabular-nums">${c.aprovacoes}</td>
                    <td class="py-1.5 text-center text-xl font-black text-emerald-400 tabular-nums">${c.vendas}</td>
                    <td class="py-1.5 pr-3 text-center">
                        <span class="inline-block min-w-[4.5rem] px-2 py-0.5 rounded-lg text-lg font-black tabular-nums ${ipcBadge(c.ipc, ipc.mediaEquipe)}">${fmtIPC(c.ipc)}</span>
                    </td>
                </tr>`).join('');

            const diaSemana = ['Domingo','Segunda','Terça','Quarta','Quinta','Sexta','Sábado'][hoje.getDay()];
            const agora = new Date();
            const hora = `${String(agora.getHours()).padStart(2,'0')}:${String(agora.getMinutes()).padStart(2,'0')}`;

            root.innerHTML = `
                <!-- Cabeçalho -->
                <div class="flex items-center justify-between gap-4 flex-wrap px-1">
                    <div class="flex items-center gap-3">
                        <div class="w-10 h-10 rounded-xl bg-brand-500 flex items-center justify-center text-white text-lg"><i class="fa-solid fa-chart-line"></i></div>
                        <div>
                            <p class="text-xl font-black text-white leading-tight">AUDAZ BI</p>
                            <p class="text-xs text-slate-500 uppercase tracking-widest font-bold">Tela da equipe</p>
                        </div>
                    </div>
                    <div class="text-center">
                        <p class="text-2xl font-black text-white">${janela.mesNome}/${janela.ano}</p>
                        <p class="text-xs text-slate-400">Mês comercial · ${formatDate(janela.inicioReal)} a ${formatDate(janela.fimEstimado)} · dia <b class="text-slate-200">${janela.diaHoje}</b> de ${janela.diasNoMes}</p>
                    </div>
                    <div class="text-right">
                        <p class="text-2xl font-black text-white">${diaSemana}, ${formatDate(hoje)}</p>
                        <p class="text-xs text-slate-500">Atualizado às ${hora} · atualiza sozinho</p>
                    </div>
                    <div class="flex items-center gap-2">
                        <button onclick="telaFullscreen()" class="text-xs font-bold text-slate-300 border border-slate-700 hover:border-brand-500/50 hover:text-brand-400 rounded-lg px-3 py-2 transition"><i class="fa-solid fa-expand mr-1.5"></i>Tela cheia</button>
                        <button onclick="switchView('dashboard')" class="text-xs font-bold text-slate-400 border border-slate-800 hover:text-slate-200 rounded-lg px-3 py-2 transition"><i class="fa-solid fa-arrow-left mr-1.5"></i>Painel</button>
                    </div>
                </div>

                <!-- Linha 1: Funil do mês + Feito hoje -->
                <div class="grid grid-cols-1 xl:grid-cols-6 gap-3">
                    <section class="xl:col-span-4 bg-slate-900/50 rounded-2xl border border-slate-800 px-5 py-3">
                        <div class="flex items-center justify-between mb-1">
                            <h3 class="text-sm font-black tracking-widest text-slate-400 uppercase flex items-center gap-2"><i class="fa-solid fa-filter text-brand-400"></i> Funil do Mês</h3>
                            <span class="text-[11px] text-slate-500 font-semibold">os 2 ramos do funil · conversão entre etapas · real / meta · ritmo vs ideal de hoje</span>
                        </div>
                        ${funilHtml}
                    </section>
                    <section class="xl:col-span-2 bg-slate-900/50 rounded-2xl border border-slate-800 px-5 py-3 flex flex-col">
                        <div class="flex items-center justify-between mb-3">
                            <h3 class="text-sm font-black tracking-widest text-slate-400 uppercase flex items-center gap-2"><i class="fa-solid fa-bolt text-amber-400"></i> Feito Hoje</h3>
                            <span class="text-[11px] text-slate-500 font-semibold">${formatDate(hoje)}</span>
                        </div>
                        <div class="grid grid-cols-2 gap-2.5 flex-1">${hojeTiles}</div>
                    </section>
                </div>

                <!-- Linha 2: Corretores -->
                <section class="bg-slate-900/50 rounded-2xl border border-slate-800 px-5 py-3 flex-1">
                    <div class="flex items-center justify-between mb-2 flex-wrap gap-2">
                        <h3 class="text-sm font-black tracking-widest text-slate-400 uppercase flex items-center gap-2"><i class="fa-solid fa-users text-sky-400"></i> Corretores — Hoje · Mês · IPC</h3>
                        <div class="flex items-center gap-4 text-[11px] text-slate-500 font-semibold">
                            <span>Ordem: análises do mês</span>
                            <span>IPC = ${ipc.modo === 'manual' ? `vendas ${ipcJanelaTexto(ipc.janelaManual)}` : 'média dos 3 meses (mês atual entra pra quem vendeu nele)'} ÷ ${ipc.divisor} · média da equipe <b class="text-brand-400">${fmtIPC(ipc.mediaEquipe)}</b></span>
                        </div>
                    </div>
                    <div class="overflow-x-auto">
                        <table class="w-full text-left border-collapse">
                            <thead>
                                <tr class="border-b-2 border-slate-800 text-[11px] text-slate-500 font-black uppercase tracking-widest">
                                    <th class="pb-2 pl-3">#</th>
                                    <th class="pb-2">Corretor</th>
                                    <th class="pb-2 text-center">Docs hoje</th>
                                    <th class="pb-2 text-center">Sem subir doc</th>
                                    <th class="pb-2 text-center text-sky-500">Análises</th>
                                    <th class="pb-2 text-center text-amber-500">Aprovações</th>
                                    <th class="pb-2 text-center text-emerald-500">Vendas</th>
                                    <th class="pb-2 pr-3 text-center">IPC</th>
                                </tr>
                            </thead>
                            <tbody>${linhas || `<tr><td colspan="8" class="py-8 text-center text-slate-500">Nenhum corretor ativo.</td></tr>`}</tbody>
                        </table>
                    </div>
                </section>`;
            // Desenha os 2 funis (SVG) e as conversões — mesmas funções do Painel.
            buildFunilSVG('telaFunilDoc', telaEtapasDoc);
            buildFunilSVG('telaFunilAg', telaEtapasAg);
            ajustarEscalaTela();
            renderTelaSemanas();
        }

        // ===== TELA — parte de baixo (rolando): RESULTADO POR SEMANA =====
        // Bloco 4: a EQUIPE, semana a semana do mês comercial — 6 etapas × semanas, cada célula
        // realizado / meta semanal (rankingsMetas.*Sem, a mesma de "Editar metas") com cor de ritmo.
        // Bloco 5: CADA CORRETOR, semana a semana — foto + nome, e por semana An · Ap · Vd em
        // destaque e Pr · Ag · Vi embaixo, mais a coluna Total do mês.
        // Mesma divisão de semanas (getSemanasMesComercial) e mesmos critérios de contagem da
        // "Evolução Semanal do Mês" (cada métrica pela SUA coluna de data e SEU mês de referência).
        // Semanas FUTURAS aparecem como "—", não como zero — zero pareceria queda de produção.
        function renderTelaSemanas() {
            const box = document.getElementById('telaExtra');
            if (!box) return;
            if (!Array.isArray(dataset) || !dataset.length) { box.innerHTML = ''; return; }

            const { inicioReal, diasNoMes, diaHoje, mesNome, ano } = getJanelaMesComercial('analises');
            const semanas = getSemanasMesComercial(inicioReal, diasNoMes);
            const nSem = semanas.length;
            const diaParaSemana = new Array(diasNoMes + 1).fill(0);
            semanas.forEach((s, wi) => s.dias.forEach(x => { diaParaSemana[x.d] = wi; }));
            const semanaHojeIdx = Math.max(0, Math.min(nSem - 1, diaParaSemana[Math.max(1, Math.min(diasNoMes, diaHoje))]));
            const lbl = s => `${s.idx}ª SEM<br><span class="font-semibold text-slate-600">${String(s.inicio.getDate()).padStart(2,'0')}–${String(s.fim.getDate()).padStart(2,'0')}</span>`;

            // contagens[etapa][semana] (equipe) e porCorretor[nome][etapa][semana]
            const ativos = getActiveCorretores();
            const ativoSet = new Set(ativos);
            const zeros = () => new Array(nSem).fill(0);
            const equipe = {}; FUNIL_ETAPAS.forEach(e => { equipe[e.key] = zeros(); });
            const porCorretor = {};
            ativos.forEach(n => { porCorretor[n] = {}; FUNIL_ETAPAS.forEach(e => { porCorretor[n][e.key] = zeros(); }); });
            const somar = (dataStr, key, corretor) => {
                const d = parseDate(dataStr);
                if (!d) return;
                const diaIdx = Math.floor((d - inicioReal) / 86400000) + 1;
                if (diaIdx < 1 || diaIdx > diasNoMes) return;
                const wi = diaParaSemana[diaIdx];
                equipe[key][wi]++;
                if (corretor && ativoSet.has(corretor)) porCorretor[corretor][key][wi]++;
            };
            filteredProspeccaoDataset.forEach(row => {
                if (metricMatchesRef(row, '_MesComercialNorm', 'Cadastro', currentRefDateProspeccao)) somar(row['Cadastro'], 'prospeccao', row.Corretor);
            });
            filteredAgendaDataset.forEach(row => {
                if (agendaMatchesRef(row, currentRefDateAgenda, 'agendamentos')) somar(agendaDateForMetric(row, 'agendamentos'), 'agendamentos', row.Corretor);
                if (isCompareceu(row) && agendaMatchesRef(row, currentRefDateAgenda, 'compareceu')) somar(agendaDateForMetric(row, 'compareceu'), 'compareceu', row.Corretor);
            });
            filteredDataset.forEach(row => {
                if (metricMatchesRef(row, 'Mês Cadastro', 'Data Cadastro', currentRefDate)) somar(row['Data Cadastro'], 'analises', row.Corretor);
                if (isAprovadoNoPeriodo(row, currentRefDate)) somar(dataAprovacaoEfetiva(row), 'aprovacoes', row.Corretor);
                if (isVendaGanhaReal(row) && metricMatchesRef(row, 'Mês Ganho', 'Data Ganho', currentRefDate)) somar(row['Data Ganho'], 'vendas', row.Corretor);
            });

            // ---------- Bloco 4: EQUIPE por semana ----------
            const METAS_SEM = { prospeccao: 'prSem', agendamentos: 'agSem', compareceu: 'coSem', analises: 'anSem', aprovacoes: 'apSem', vendas: 'vdSem' };
            const metaSem = key => Math.round((rankingsMetas && rankingsMetas[METAS_SEM[key]]) || 0);
            const corPct = (real, meta, futura) => {
                if (futura) return 'text-slate-700';
                if (meta <= 0) return real > 0 ? 'text-slate-200' : 'text-slate-600';
                const p = real / meta;
                return p >= 1 ? 'text-emerald-400' : (p >= 0.8 ? 'text-amber-400' : (real > 0 ? 'text-rose-400' : 'text-slate-600'));
            };
            const linhasEquipe = FUNIL_ETAPAS.map(e => {
                const meta = metaSem(e.key);
                const cl = FUNIL_CORES[e.color] || FUNIL_CORES.sky;
                const cels = semanas.map((s, wi) => {
                    const futura = wi > semanaHojeIdx;
                    const v = equipe[e.key][wi];
                    // Semana futura: "—" se vazia; se já tem algo lançado pra frente (ex.: visita
                    // agendada pra semana que vem), mostra o número esmaecido, sem meta/%.
                    if (futura) return `<td class="py-2.5 text-center text-xl font-black ${v > 0 ? 'text-slate-500' : 'text-slate-700'}" title="Semana ainda não começou">${v > 0 ? v : '—'}</td>`;
                    const pct = meta > 0 ? Math.round((v / meta) * 100) : null;
                    return `<td class="py-2.5 text-center ${wi === semanaHojeIdx ? 'bg-brand-500/5' : ''}">
                        <span class="text-2xl font-black tabular-nums ${corPct(v, meta, false)}">${v}</span>
                        ${meta > 0 ? `<span class="text-xs text-slate-500 font-semibold"> / ${meta}</span><span class="block text-[10px] font-bold tabular-nums ${corPct(v, meta, false)}">${pct}%</span>` : ''}
                    </td>`;
                }).join('');
                const total = equipe[e.key].reduce((a, b) => a + b, 0);
                return `<tr class="border-b border-slate-800/40">
                    <td class="py-2.5 pl-3 whitespace-nowrap">
                        <span class="inline-flex items-center gap-2 text-sm font-bold uppercase tracking-wider ${cl.text}"><i class="fa-solid ${e.icon}"></i>${e.label}</span>
                        ${meta > 0 ? `<span class="block text-[10px] text-slate-500 pl-6">meta ${meta}/sem</span>` : ''}
                    </td>
                    ${cels}
                    <td class="py-2.5 pr-3 text-center text-2xl font-black text-white tabular-nums bg-slate-950/40">${total}</td>
                </tr>`;
            }).join('');

            // ---------- Bloco 5: CADA CORRETOR por semana ----------
            const mini = (n, cor, titulo) => `<span title="${titulo}" class="tabular-nums ${n > 0 ? cor : 'text-slate-700'}">${n}</span>`;
            const celCorretor = (c, wi, futura) => {
                const g = porCorretor[c];
                if (futura) {
                    const tem = FUNIL_ETAPAS.some(e => g[e.key][wi] > 0);
                    if (!tem) return `<td class="py-2 text-center text-slate-700 text-lg" title="Semana ainda não começou">—</td>`;
                }
                return `<td class="py-2 text-center ${wi === semanaHojeIdx ? 'bg-brand-500/5' : ''} ${futura ? 'opacity-50' : ''}">
                    <div class="text-lg font-black leading-tight space-x-2">${mini(g.analises[wi], 'text-sky-400', 'Análises')}${mini(g.aprovacoes[wi], 'text-amber-400', 'Aprovações')}${mini(g.vendas[wi], 'text-emerald-400', 'Vendas')}</div>
                    <div class="text-[11px] font-bold leading-tight space-x-1.5 mt-0.5">${mini(g.prospeccao[wi], 'text-pink-400', 'Prospecção')}<span class="text-slate-700">·</span>${mini(g.agendamentos[wi], 'text-violet-400', 'Agendamentos')}<span class="text-slate-700">·</span>${mini(g.compareceu[wi], 'text-cyan-400', 'Compareceu')}</div>
                </td>`;
            };
            const totalDe = (c, key) => porCorretor[c][key].reduce((a, b) => a + b, 0);
            const ordem = ativos.slice().sort((a, b) => (totalDe(b, 'analises') - totalDe(a, 'analises')) || (totalDe(b, 'vendas') - totalDe(a, 'vendas')) || a.localeCompare(b));
            const linhasCorretor = ordem.map((c, i) => {
                const cels = semanas.map((s, wi) => celCorretor(c, wi, wi > semanaHojeIdx)).join('');
                return `<tr class="border-b border-slate-800/40 ${i % 2 ? 'bg-slate-950/30' : ''}">
                    <td class="py-2 pl-3 whitespace-nowrap">
                        <div class="flex items-center gap-2.5">
                            ${corretorAvatarInner(c, 'w-9 h-9', 'text-xs', 'shrink-0 ring-2 ring-slate-800')}
                            <span class="text-base font-bold text-slate-100">${c}</span>
                        </div>
                    </td>
                    ${cels}
                    <td class="py-2 pr-3 text-center bg-slate-950/40">
                        <div class="text-lg font-black leading-tight space-x-2">${mini(totalDe(c,'analises'), 'text-sky-400', 'Análises')}${mini(totalDe(c,'aprovacoes'), 'text-amber-400', 'Aprovações')}${mini(totalDe(c,'vendas'), 'text-emerald-400', 'Vendas')}</div>
                        <div class="text-[11px] font-bold leading-tight space-x-1.5 mt-0.5">${mini(totalDe(c,'prospeccao'), 'text-pink-400', 'Prospecção')}<span class="text-slate-700">·</span>${mini(totalDe(c,'agendamentos'), 'text-violet-400', 'Agendamentos')}<span class="text-slate-700">·</span>${mini(totalDe(c,'compareceu'), 'text-cyan-400', 'Compareceu')}</div>
                    </td>
                </tr>`;
            }).join('');

            const thSemanas = semanas.map((s, wi) => `<th class="pb-2 text-center ${wi === semanaHojeIdx ? 'text-brand-400' : (wi > semanaHojeIdx ? 'text-slate-700' : 'text-slate-500')}">${lbl(s)}${wi === semanaHojeIdx ? '<br><span class="text-[9px] font-black text-brand-400">ATUAL</span>' : ''}</th>`).join('');
            const legendaCorretor = `<span class="text-sky-400">Análises</span> · <span class="text-amber-400">Aprovações</span> · <span class="text-emerald-400">Vendas</span> &nbsp;<span class="text-slate-600">/</span>&nbsp; <span class="text-pink-400">Prospecção</span> · <span class="text-violet-400">Agendamentos</span> · <span class="text-cyan-400">Compareceu</span>`;

            box.innerHTML = `
                <div class="flex items-center justify-center gap-2 text-[11px] text-slate-600 font-bold uppercase tracking-widest -mb-2"><i class="fa-solid fa-chevron-down"></i> Resultado por semana · ${mesNome}/${ano} <i class="fa-solid fa-chevron-down"></i></div>

                <section class="bg-slate-900/50 rounded-2xl border border-slate-800 px-5 py-4">
                    <div class="flex items-center justify-between mb-2 flex-wrap gap-2">
                        <h3 class="text-sm font-black tracking-widest text-slate-400 uppercase flex items-center gap-2"><i class="fa-solid fa-people-group text-brand-400"></i> Resultado da Equipe por Semana</h3>
                        <span class="text-[11px] text-slate-500 font-semibold">realizado / meta semanal · semana futura: "—" (ou o que já foi lançado pra frente, esmaecido)</span>
                    </div>
                    <div class="overflow-x-auto">
                        <table class="w-full text-left border-collapse">
                            <thead><tr class="border-b-2 border-slate-800 text-[11px] font-black uppercase tracking-widest">
                                <th class="pb-2 pl-3 text-slate-500">Etapa</th>${thSemanas}<th class="pb-2 pr-3 text-center text-slate-300">Total mês</th>
                            </tr></thead>
                            <tbody>${linhasEquipe}</tbody>
                        </table>
                    </div>
                </section>

                <section class="bg-slate-900/50 rounded-2xl border border-slate-800 px-5 py-4">
                    <div class="flex items-center justify-between mb-2 flex-wrap gap-2">
                        <h3 class="text-sm font-black tracking-widest text-slate-400 uppercase flex items-center gap-2"><i class="fa-solid fa-user-group text-sky-400"></i> Resultado de Cada Corretor por Semana</h3>
                        <span class="text-[11px] font-semibold">${legendaCorretor}</span>
                    </div>
                    <div class="overflow-x-auto">
                        <table class="w-full text-left border-collapse">
                            <thead><tr class="border-b-2 border-slate-800 text-[11px] font-black uppercase tracking-widest">
                                <th class="pb-2 pl-3 text-slate-500">Corretor</th>${thSemanas}<th class="pb-2 pr-3 text-center text-slate-300">Total mês</th>
                            </tr></thead>
                            <tbody>${linhasCorretor || `<tr><td colspan="${nSem + 2}" class="py-6 text-center text-slate-500">Nenhum corretor ativo.</td></tr>`}</tbody>
                        </table>
                    </div>
                </section>`;
        }

        // Faz a Tela caber SEMPRE sem rolagem, em qualquer TV e com qualquer quantidade de
        // corretores: mede a altura natural do conteúdo e aplica um `zoom` proporcional quando
        // ela passa da altura da janela. Nunca amplia (zoom máximo 1) — só encolhe o necessário.
        function ajustarEscalaTela() {
            const root = document.getElementById('telaRoot');
            if (!root || activeView !== 'tela') return;
            root.style.zoom = '1';
            // Rola INSTANTÂNEO até a Tela (sem animação), pra medir com a posição final de verdade —
            // com a barra de navegação rolada pra fora sobra o máximo de altura pra TV.
            const sec = document.getElementById('telaSection');
            if (sec) window.scrollTo(0, Math.max(0, sec.getBoundingClientRect().top + window.scrollY - 12));
            const top = root.getBoundingClientRect().top;
            const disponivel = window.innerHeight - top - 16;
            if (disponivel <= 200) return;
            // Iterativo: reduzir o zoom ALARGA o layout em px CSS, e os funis (SVG que escala pela
            // largura) ficam mais altos, anulando parte da redução. Então mede → aplica → mede de
            // novo, até a altura VISUAL (getBoundingClientRect, já com o zoom) caber. Converge em 2-3.
            let z = 1;
            for (let i = 0; i < 4; i++) {
                const visual = root.getBoundingClientRect().height;
                if (visual <= disponivel + 1) break;
                z = Math.max(0.5, z * (disponivel / visual));
                root.style.zoom = String(z);
            }
        }
        let telaResizeTimer = null;
        window.addEventListener('resize', () => {
            if (activeView !== 'tela') return;
            clearTimeout(telaResizeTimer);
            telaResizeTimer = setTimeout(ajustarEscalaTela, 150);
        });

        function telaFullscreen() {
            const el = document.documentElement;
            if (document.fullscreenElement) { document.exitFullscreen && document.exitFullscreen(); return; }
            (el.requestFullscreen || el.webkitRequestFullscreen || function(){}).call(el);
        }

        // ===== NAVEGADOR DO PAINEL (barra fixa com os 5 grupos) =====
        // Painel em ABAS (14/12/2026): o botão mostra só aquele grupo (antes rolava até ele numa
        // página de ~13 mil px). A aba escolhida fica salva neste navegador.
        const PAINEL_ABAS = ['grupoResultado', 'grupoRitmo', 'grupoEquipe', 'grupoHistorico', 'grupoAlertas'];
        let painelAba = (() => { try { const v = localStorage.getItem(`${appId}-painel-aba`); return PAINEL_ABAS.includes(v) ? v : 'grupoResultado'; } catch (e) { return 'grupoResultado'; } })();
        function aplicarAbaPainel() {
            PAINEL_ABAS.forEach(g => { const el = document.getElementById(g); if (el) el.classList.toggle('painel-aba-oculta', g !== painelAba); });
            document.querySelectorAll('.painel-nav-btn').forEach(b => {
                const on = b.dataset.grupo === painelAba;
                b.classList.toggle('painel-aba-ativa', on);
                b.setAttribute('aria-selected', on ? 'true' : 'false');
            });
            // Gráficos criados com a aba escondida nascem com largura 0: avisa pra se redimensionarem.
            requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
        }
        function painelIrPara(gid) {
            if (!PAINEL_ABAS.includes(gid)) return;
            painelAba = gid;
            saveLocalSetting(`${appId}-painel-aba`, gid);
            if (activeView !== 'dashboard') switchView('dashboard');
            aplicarAbaPainel();
            const nav = document.getElementById('painelNav');
            if (nav && nav.getBoundingClientRect().top < 0) document.getElementById('dashboardView').scrollIntoView({ block: 'start' });
        }
        // Algum atalho do BI rola até um bloco que está numa aba escondida (ex.: um link pro Ritmo
        // do Mês): abre a aba dele antes, senão o scroll não acharia nada.
        (function () {
            const original = Element.prototype.scrollIntoView;
            Element.prototype.scrollIntoView = function () {
                const grupo = this.closest && this.closest('.painel-grupo.painel-aba-oculta');
                if (grupo && grupo.id) { painelAba = grupo.id; aplicarAbaPainel(); }
                return original.apply(this, arguments);
            };
        })();
        function instalarNavegadorPainel() { aplicarAbaPainel(); }

        // Com 1 equipe só, "Ranking Geral de Equipes" (1 linha) e o donut "Desempenho por Equipe"
        // (100% de uma fatia) não informam nada — somem sozinhos. Voltam se surgir uma 2ª equipe.
        function ajustarBlocosEquipe() {
            const n = new Set((dataset || []).map(r => r.Equipe).filter(Boolean)).size;
            const soUma = n <= 1;
            const a = document.getElementById('rankingEquipesCard');
            const b = document.getElementById('performanceEquipeCard');
            if (a) a.classList.toggle('hidden', soUma);
            if (b) b.classList.toggle('hidden', soUma);
        }

        // Visão Geral é só pra quem tem login de diretor; quem não tem abre/fica no Organograma (Equipe).
        let visaoInicialAutomatica = false;
        function switchView(viewName) {
            if (typeof linkGerente !== 'undefined' && linkGerente && (viewName === 'visao' || viewName === 'plantoes')) viewName = 'organograma'; // link do gerente: telas regionais ficam de fora
            if (viewName === 'visao' && !isDiretor) viewName = 'organograma';
            if (viewName === 'presenca' && (!isDiretor || (typeof linkGerente !== 'undefined' && linkGerente))) viewName = 'organograma';
            if (viewName !== 'organograma') visaoInicialAutomatica = false;
            activeView = viewName;
            // O Mapa de Calor só existe nas views "dashboard" e "calendar" (é inline no painel) —
            // redesenhá-lo ao entrar em Rankings/Corretor/Plantões era ~12ms jogados fora em TODA
            // troca de aba, contribuindo pro travamento que o usuário reportou.
            if (viewName === 'calendar') renderCalendarTab();
            const onCls = "flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold transition bg-slate-800 text-slate-100";
            const offCls = "flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold transition text-slate-400 hover:text-slate-200";
            const linkDashboard = document.getElementById('navLinkDashboard');
            const linkCalendar = document.getElementById('navLinkCalendar');
            const linkRankings = document.getElementById('navLinkRankings');
            const linkCorretor = document.getElementById('navLinkCorretor');
            const linkOrganograma = document.getElementById('navLinkOrganograma');
            const linkPlantoes = document.getElementById('navLinkPlantoes');
            const linkTela = document.getElementById('navLinkTela');
            const linkVisao = document.getElementById('navLinkVisao');
            if (linkVisao) linkVisao.className = viewName === 'visao' ? onCls : offCls;
            if (linkDashboard) linkDashboard.className = viewName === 'dashboard' ? onCls : offCls;
            if (linkCalendar) linkCalendar.className = viewName === 'calendar' ? onCls : offCls;
            if (linkRankings) linkRankings.className = viewName === 'rankings' ? onCls : offCls;
            if (linkCorretor) linkCorretor.className = viewName === 'corretor' ? onCls : offCls;
            if (linkOrganograma) linkOrganograma.className = viewName === 'organograma' ? onCls : offCls;
            if (linkPlantoes) linkPlantoes.className = viewName === 'plantoes' ? onCls : offCls;
            if (linkTela) linkTela.className = viewName === 'tela' ? onCls : offCls;
            const linkPresenca = document.getElementById('navLinkPresenca');
            if (linkPresenca) linkPresenca.className = viewName === 'presenca' ? onCls : offCls;

            // "Rankings", "Corretor" e "Plantões" são telas dedicadas (escondem todo o resto do
            // Painel — Hero, KPIs, Funil, Calendário — que hoje é inline aqui dentro — e mostram só a
            // própria seção). Nas outras views (dashboard/calendar) as três somem, pra não duplicar
            // conteúdo — Calendário só rola até #calendarView, mantendo o resto visível.
            const dashboardViewEl = document.getElementById('dashboardView');
            const quickSection = document.getElementById('quickRankingsSection');
            const corretorSection = document.getElementById('corretorSection');
            const organogramaSection = document.getElementById('organogramaSection');
            const visaoSection = document.getElementById('visaoSection');
            const plantoesSection = document.getElementById('plantoesSection');
            const telaSection = document.getElementById('telaSection');
            const presencaSection = document.getElementById('presencaSection');
            const calSection = document.getElementById('calendarView');
            const secoesDedicadas = ['visao', 'rankings', 'corretor', 'organograma', 'plantoes', 'tela', 'calendar', 'presenca'];
            if (dashboardViewEl) {
                Array.from(dashboardViewEl.children).forEach(child => {
                    if (child === quickSection) { child.classList.toggle('hidden', viewName !== 'rankings'); return; }
                    if (child === corretorSection) { child.classList.toggle('hidden', viewName !== 'corretor'); return; }
                    if (child === organogramaSection) { child.classList.toggle('hidden', viewName !== 'organograma'); return; }
                    if (child === visaoSection) { child.classList.toggle('hidden', viewName !== 'visao'); return; }
                    if (child === plantoesSection) { child.classList.toggle('hidden', viewName !== 'plantoes'); return; }
                    if (child === telaSection) { child.classList.toggle('hidden', viewName !== 'tela'); return; }
                    if (child === presencaSection) { child.classList.toggle('hidden', viewName !== 'presenca'); return; }
                    if (child === calSection) { child.classList.toggle('hidden', viewName !== 'calendar'); return; }
                    child.classList.toggle('hidden', secoesDedicadas.includes(viewName));
                });
            }
            // Filtros somem nas telas de exibição (Rankings e Tela/TV) — são telas pra olhar, não pra operar.
            const filtersBar = document.getElementById('filtersBar');
            if (filtersBar) filtersBar.classList.toggle('hidden', viewName === 'rankings' || viewName === 'tela' || viewName === 'organograma' || viewName === 'visao' || viewName === 'presenca');
            if (viewName === 'corretor') renderCorretorCards();
            if (viewName === 'organograma') renderOrganograma();
            if (viewName === 'visao') renderVisaoGeral();
            if (viewName === 'plantoes') renderPlantoes();
            if (viewName === 'tela') renderTela();
            if (viewName === 'presenca' && typeof renderPresenca === 'function') renderPresenca();
            // Entrando nos Rankings: redesenha se algo mudou enquanto a aba estava fechada
            // (drawQuickRankings marca `quickRankingsPendente` em vez de renderizar à toa).
            if (viewName === 'rankings' && quickRankingsPendente) drawQuickRankings();

            const sb = document.getElementById('sidebar');
            if (sb) {
                if (viewName === 'rankings' || viewName === 'tela') {
                    if (rankingsViewSidebarWasVisible === null) rankingsViewSidebarWasVisible = sb.style.display !== 'none';
                    sb.style.display = 'none';
                } else if (rankingsViewSidebarWasVisible !== null) {
                    if (rankingsViewSidebarWasVisible) sb.style.display = '';
                    rankingsViewSidebarWasVisible = null;
                }
            }

            const targetId = viewName === 'calendar' ? 'calendarView' : (viewName === 'rankings' ? 'quickRankingsSection' : (viewName === 'corretor' ? 'corretorSection' : (viewName === 'plantoes' ? 'plantoesSection' : (viewName === 'tela' ? 'telaSection' : (viewName === 'presenca' ? 'presencaSection' : 'dashboardView')))));
            const target = document.getElementById(targetId);
            // Tela (TV) rola instantâneo dentro de ajustarEscalaTela() — o smooth aqui brigaria com ela.
            if (target && viewName !== 'tela') target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }

        // ====== PLANTÕES: semana inteira (7 colunas), as 3 escalas (Diamond/Roleta/Represados)
        // empilhadas dentro de cada dia, vagas fixas por escala, status Confirmado/Aguardando por
        // pessoa, edição num modal por (escala, dia). Cada pessoa na fila agora é
        // { nome, confirmado } — não mais uma string simples.
        // ESCALAS CONFIGURÁVEIS (pedido 15/09/2026): o gestor renomeia (ex.: Roleta → C2S), troca
        // cor/ícone/vagas, adiciona e remove escalas — tudo salvo na nuvem. A `key` é fixa e interna
        // (é o que indexa escalasPlantao/vagas/info); só o `label` muda. As 3 originais continuam
        // com as keys 'diamond'/'roleta'/'represados' pra nada do histórico se perder.
        const PLANTAO_CORES = ['violet', 'emerald', 'amber', 'sky', 'rose', 'cyan', 'indigo', 'orange', 'pink', 'teal', 'lime', 'fuchsia'];
        const PLANTAO_ICONES = ['fa-gem', 'fa-bullseye', 'fa-users', 'fa-phone', 'fa-star', 'fa-fire', 'fa-bolt', 'fa-house', 'fa-crown', 'fa-rocket', 'fa-handshake', 'fa-flag'];
        const PLANTAO_ESCALAS_PADRAO = [
            { key: 'diamond', label: 'Diamond', cor: 'violet', icon: 'fa-gem' },
            { key: 'roleta', label: 'Roleta', cor: 'emerald', icon: 'fa-bullseye' },
            { key: 'represados', label: 'Represados', cor: 'amber', icon: 'fa-users' }
        ];
        let plantaoEscalasCfg = PLANTAO_ESCALAS_PADRAO.map(e => Object.assign({}, e));
        // TURNOS (28/12/2026): uma escala pode ser dividida em Manhã e Tarde (`turnos: true`). Cada
        // pessoa na fila ganha `turno: 'M' | 'T'`, e as vagas da escala valem POR turno. A fila
        // continua uma lista só por dia — resumo da semana, total e impressão seguem lendo p.nome.
        // Sem `turnos` definido, o "Plantão Passaré" já nasce com turnos (pedido do gestor).
        const PLANTAO_TURNOS = [{ k: 'M', rot: 'Manhã', ico: 'fa-sun', cls: 'text-amber-300' }, { k: 'T', rot: 'Tarde', ico: 'fa-cloud-sun', cls: 'text-orange-300' }];
        function plantaoCfgLimpa(e) { const o = { key: e.key, label: e.label || e.key, cor: e.cor || 'violet', icon: e.icon || 'fa-star' }; if (e.turnos !== undefined) o.turnos = !!e.turnos; return o; }
        const plantaoTemTurnos = e => e.turnos !== undefined ? !!e.turnos : /plant[aã]o\s+passar/i.test(stripDiacritics(e.label || ''));
        let ESCALAS_PLANTAO_DEF = [];   // derivada de plantaoEscalasCfg (com as classes Tailwind)
        function plantaoDefDe(e) { const c = PLANTAO_CORES.includes(e.cor) ? e.cor : 'violet'; return { key: e.key, label: e.label || e.key, cor: c, icon: e.icon || 'fa-star', turnos: plantaoTemTurnos(e), text: `text-${c}-400`, bg: `bg-${c}-500/15`, border: `border-${c}-500/40` }; }
        function rebuildEscalasPlantaoDef() {
            ESCALAS_PLANTAO_DEF = plantaoEscalasCfg.map(plantaoDefDe);
            // garante as estruturas por escala (uma escala nova entra vazia; uma removida mantém os dados guardados)
            plantaoEscalasCfg.forEach(e => {
                if (!escalasPlantao[e.key]) escalasPlantao[e.key] = {};
                if (vagasPorEscala[e.key] === undefined) vagasPorEscala[e.key] = 2;
                if (plantaoInfoEscala[e.key] === undefined) plantaoInfoEscala[e.key] = '';
            });
        }
        function loadPlantaoEscalasCfg() {
            try {
                const saved = JSON.parse(localStorage.getItem(`${appId}-plantao-escalas`) || 'null');
                if (Array.isArray(saved) && saved.length) plantaoEscalasCfg = saved.filter(e => e && e.key).map(plantaoCfgLimpa);
            } catch (e) {}
            rebuildEscalasPlantaoDef();
        }
        function savePlantaoEscalasCfg() {
            rebuildEscalasPlantaoDef();
            saveLocalSetting(`${appId}-plantao-escalas`, JSON.stringify(plantaoEscalasCfg));
            saveLocalSetting(`${appId}-vagas-por-escala`, JSON.stringify(vagasPorEscala));
            pushCloudSettings();
        }
        // Notas livres por escala (ex.: regras de tolerância/horário) — editáveis pelo diretor,
        // mostradas na barra lateral "Informações Importantes". Puramente informativo, não afeta
        // nenhum cálculo.
        let plantaoInfoEscala = { diamond: '', roleta: '', represados: '' };
        function loadPlantaoInfoEscala() {
            try {
                const saved = JSON.parse(localStorage.getItem(`${appId}-plantao-info-escala`) || 'null');
                if (saved && typeof saved === 'object') plantaoInfoEscala = Object.assign({ diamond: '', roleta: '', represados: '' }, saved);
            } catch (e) {}
        }
        let plantaoInfoEditando = null; // chave da escala com o textarea aberto, ou null
        function toggleEditarInfoEscala(key) {
            plantaoInfoEditando = (plantaoInfoEditando === key) ? null : key;
            renderPlantaoInfoEscala();
        }
        function salvarInfoEscala(key) {
            const ta = document.getElementById(`plantaoInfoInput-${key}`);
            plantaoInfoEscala[key] = ta ? ta.value.trim() : '';
            saveLocalSetting(`${appId}-plantao-info-escala`, JSON.stringify(plantaoInfoEscala));
            pushCloudSettings();
            plantaoInfoEditando = null;
            renderPlantaoInfoEscala();
        }
        // Uma linha que começa com seta (➡️, →, -> ou =>) vira um "card de dica" destacado (fundo
        // colorido da escala + ícone de seta) em vez de texto corrido — deixa a regra principal
        // (ex.: "Tolerância: 9h30 | Distribuição: 9h20") separada visualmente da dica/consequência
        // (ex.: "Chegue antes pra garantir suas oportunidades"), sem precisar de 2 campos rígidos —
        // o diretor só digita a seta na frente da linha que quer destacar.
        function renderTextoInfoEscala(texto, escalaDef) {
            if (!texto) return '<p class="text-xs italic text-slate-600">Sem observações — clique pra adicionar</p>';
            const SETA_RE = /^(➡️|➡|→|->|=>)\s*/;
            return texto.split('\n').filter(l => l.trim()).map(linha => {
                const trimmed = linha.trim();
                if (SETA_RE.test(trimmed)) {
                    const limpo = trimmed.replace(SETA_RE, '');
                    return `
                        <div class="flex items-start gap-2 mt-2 ${escalaDef.bg} rounded-lg px-2.5 py-2">
                            <i class="fa-solid fa-arrow-right ${escalaDef.text} text-[10px] mt-0.5 shrink-0"></i>
                            <span class="text-xs text-slate-200 leading-snug">${limpo}</span>
                        </div>`;
                }
                return `<p class="text-sm text-slate-200 font-semibold leading-snug">${trimmed}</p>`;
            }).join('');
        }
        function renderPlantaoInfoEscala() {
            const el = document.getElementById('plantaoInfoEscalaList');
            if (!el) return;
            el.innerHTML = ESCALAS_PLANTAO_DEF.map(e => {
                if (plantaoInfoEditando === e.key) {
                    return `
                        <div class="border-l-2 ${e.border} pl-3" onclick="event.stopPropagation()">
                            <div class="flex items-center gap-1.5 mb-1.5">
                                <i class="fa-solid ${e.icon} ${e.text} text-sm"></i>
                                <span class="text-xs font-extrabold uppercase ${e.text}">${e.label}</span>
                            </div>
                            <textarea id="plantaoInfoInput-${e.key}" rows="4" placeholder="Ex.: Tolerância: 9h30 | Distribuição: 9h20&#10;➡️ Chegue antes para garantir suas oportunidades." class="w-full bg-slate-950 border border-slate-800 text-xs rounded-lg px-2.5 py-2 text-slate-200 outline-none focus:border-brand-500 transition resize-none">${plantaoInfoEscala[e.key] || ''}</textarea>
                            <button onclick="salvarInfoEscala('${e.key}')" class="mt-1.5 text-xs font-bold text-brand-400 hover:text-brand-300 transition">Salvar</button>
                        </div>`;
                }
                return `
                    <div class="border-l-2 ${e.border} pl-3 cursor-pointer group" onclick="toggleEditarInfoEscala('${e.key}')">
                        <div class="flex items-center gap-1.5 mb-1.5">
                            <i class="fa-solid ${e.icon} ${e.text} text-sm"></i>
                            <span class="text-xs font-extrabold uppercase ${e.text}">${e.label}</span>
                            <i class="fa-solid fa-pen text-[10px] text-slate-600 group-hover:text-slate-400 ml-auto"></i>
                        </div>
                        ${renderTextoInfoEscala(plantaoInfoEscala[e.key], e)}
                    </div>`;
            }).join('');
        }
        // Capacidade máxima por escala — era fixa (Diamond=3/Roleta=2/Represados=1), agora
        // editável pelo diretor no modal "Capacidade das Escalas". Reduzir a capacidade abaixo do
        // que já está preenchido num dia NÃO remove ninguém da fila (evita perder dado real) — só
        // trava novas adições e o contador mostra "4/3 vagas" até alguém tirar manualmente.
        let vagasPorEscala = { diamond: 3, roleta: 2, represados: 1 };
        function loadVagasPorEscala() {
            try {
                const saved = JSON.parse(localStorage.getItem(`${appId}-vagas-por-escala`) || 'null');
                if (saved && typeof saved === 'object') vagasPorEscala = Object.assign({ diamond: 3, roleta: 2, represados: 1 }, saved);
            } catch (e) {}
        }
        // Rascunho editado no modal; só vira definitivo no Salvar.
        let plantaoEscalasRascunho = null;
        function abrirPlantaoVagasModal() {
            plantaoEscalasRascunho = plantaoEscalasCfg.map(e => Object.assign({ vagas: vagasPorEscala[e.key] }, e));
            renderPlantaoEscalasEditor();
            document.getElementById('plantaoVagasModal').classList.remove('hidden');
        }
        function renderPlantaoEscalasEditor() {
            const el = document.getElementById('plantaoEscalasEditor');
            if (!el) return;
            const r = plantaoEscalasRascunho;
            el.innerHTML = r.map((e, i) => {
                const c = PLANTAO_CORES.includes(e.cor) ? e.cor : 'violet';
                const temDados = Object.values(escalasPlantao[e.key] || {}).some(f => f && f.length);
                return `<div class="flex items-center gap-2 bg-slate-950/60 border border-${c}-500/30 rounded-xl px-3 py-2">
                    <div class="h-8 w-8 rounded-lg bg-${c}-500/15 text-${c}-400 flex items-center justify-center shrink-0"><i class="fa-solid ${e.icon}"></i></div>
                    <input value="${(e.label || '').replace(/"/g, '&quot;')}" placeholder="Nome da escala" oninput="plantaoEscalasRascunho[${i}].label=this.value" class="flex-1 min-w-[110px] bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-sm font-bold text-slate-100 outline-none focus:border-brand-500">
                    <select onchange="plantaoEscalasRascunho[${i}].cor=this.value; renderPlantaoEscalasEditor()" title="Cor" class="bg-slate-950 border border-slate-800 rounded-lg px-1.5 py-1.5 text-xs text-${c}-300">${PLANTAO_CORES.map(x => `<option value="${x}" ${x === c ? 'selected' : ''}>${x}</option>`).join('')}</select>
                    <select onchange="plantaoEscalasRascunho[${i}].icon=this.value; renderPlantaoEscalasEditor()" title="Ícone" class="bg-slate-950 border border-slate-800 rounded-lg px-1.5 py-1.5 text-xs text-slate-300">${PLANTAO_ICONES.map(x => `<option value="${x}" ${x === e.icon ? 'selected' : ''}>${x.replace('fa-', '')}</option>`).join('')}</select>
                    <label class="flex items-center gap-1 text-[10px] text-slate-400 shrink-0 cursor-pointer" title="Divide a escala em Manhã e Tarde; as vagas valem por turno"><input type="checkbox" ${plantaoTemTurnos(e) ? 'checked' : ''} onchange="plantaoEscalasRascunho[${i}].turnos=this.checked; renderPlantaoEscalasEditor()" class="accent-amber-400"> Manhã/Tarde</label>
                    <label class="flex items-center gap-1 text-[10px] text-slate-500 shrink-0">vagas${plantaoTemTurnos(e) ? '/turno' : ''} <input type="number" min="0" value="${e.vagas}" onchange="plantaoEscalasRascunho[${i}].vagas=Math.max(0, parseInt(this.value,10)||0)" class="w-14 bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-sm text-slate-200 text-center"></label>
                    <div class="flex flex-col gap-0.5 shrink-0"><button onclick="plantaoMoverEscala(${i},-1)" ${i === 0 ? 'disabled' : ''} class="text-slate-500 hover:text-slate-200 disabled:opacity-20 text-[10px]"><i class="fa-solid fa-chevron-up"></i></button><button onclick="plantaoMoverEscala(${i},1)" ${i === r.length - 1 ? 'disabled' : ''} class="text-slate-500 hover:text-slate-200 disabled:opacity-20 text-[10px]"><i class="fa-solid fa-chevron-down"></i></button></div>
                    <button onclick="plantaoRemoverEscala(${i})" title="${temDados ? 'Remover (os dias já escalados ficam guardados)' : 'Remover'}" class="text-slate-600 hover:text-rose-400 shrink-0"><i class="fa-solid fa-trash text-xs"></i></button>
                </div>`;
            }).join('') || '<p class="text-xs text-slate-500">Nenhuma escala — adicione pelo menos uma.</p>';
        }
        function plantaoAdicionarEscala() {
            const usados = new Set(plantaoEscalasRascunho.map(e => e.key));
            let key = 'escala' + Date.now().toString(36).slice(-4);
            while (usados.has(key)) key += 'x';
            const cor = PLANTAO_CORES[plantaoEscalasRascunho.length % PLANTAO_CORES.length];
            plantaoEscalasRascunho.push({ key, label: '', cor, icon: 'fa-star', vagas: 2 });
            renderPlantaoEscalasEditor();
            setTimeout(() => { const inputs = document.querySelectorAll('#plantaoEscalasEditor input[placeholder]'); const u = inputs[inputs.length - 1]; if (u) u.focus(); }, 30);
        }
        function plantaoRemoverEscala(i) { plantaoEscalasRascunho.splice(i, 1); renderPlantaoEscalasEditor(); }
        function plantaoMoverEscala(i, d) { const j = i + d; if (j < 0 || j >= plantaoEscalasRascunho.length) return; const t = plantaoEscalasRascunho[i]; plantaoEscalasRascunho[i] = plantaoEscalasRascunho[j]; plantaoEscalasRascunho[j] = t; renderPlantaoEscalasEditor(); }
        function fecharPlantaoVagasModal() {
            document.getElementById('plantaoVagasModal').classList.add('hidden');
        }
        function salvarVagasPorEscala() {
            const r = (plantaoEscalasRascunho || []).map(e => Object.assign({}, e, { label: (e.label || '').trim() }));
            if (!r.length) { showToast('Deixe pelo menos uma escala.', true); return; }
            if (r.some(e => !e.label)) { showToast('Toda escala precisa de um nome.', true); return; }
            r.forEach(e => { vagasPorEscala[e.key] = Math.max(0, parseInt(e.vagas, 10) || 0); });
            plantaoEscalasCfg = r.map(e => plantaoCfgLimpa(Object.assign({}, e, { turnos: plantaoTemTurnos(e) })));
            savePlantaoEscalasCfg();
            fecharPlantaoVagasModal();
            renderPlantoes();
            renderPlantaoInfoEscala();
            showToast('Escalas salvas.');
        }

        let plantaoSemanaRef = new Date();
        let plantaoModalEscala = null; // chave da escala aberta no modal, ou null
        let plantaoModalIso = null; // 'YYYY-MM-DD' do dia aberto no modal, ou null

        function mudarSemanaPlantao(delta) {
            plantaoSemanaRef = delta === 0
                ? new Date()
                : new Date(plantaoSemanaRef.getFullYear(), plantaoSemanaRef.getMonth(), plantaoSemanaRef.getDate() + delta * 7);
            renderPlantoes();
        }

        function plantaoDataISO(ano, mesIdx, dia) {
            return `${ano}-${String(mesIdx + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
        }

        // Abre o modal de edição de UMA escala num dia específico (clique num bloco da coluna).
        function abrirPlantaoDiaModal(escalaKey, iso) {
            plantaoModalEscala = escalaKey;
            plantaoModalIso = iso;
            renderPlantaoDiaModalConteudo();
            document.getElementById('plantaoDiaModal').classList.remove('hidden');
        }
        function fecharPlantaoDiaModal() {
            plantaoModalEscala = null;
            plantaoModalIso = null;
            document.getElementById('plantaoDiaModal').classList.add('hidden');
        }

        // Preenche o modal com o título (data + escala), a fila editável (avatar + nome + status
        // Confirmado/Aguardando clicável + ▲▼✕) e o select "+ Adicionar corretor" — some sozinho
        // quando as vagas daquela escala já estão completas.
        function renderPlantaoDiaModalConteudo() {
            const escalaKey = plantaoModalEscala, iso = plantaoModalIso;
            if (!escalaKey || !iso) return;
            const escalaDef = ESCALAS_PLANTAO_DEF.find(e => e.key === escalaKey);
            const [ano, mes, dia] = iso.split('-').map(Number);
            const dataObj = new Date(ano, mes - 1, dia);
            const tituloEl = document.getElementById('plantaoDiaModalTitulo');
            const subtituloEl = document.getElementById('plantaoDiaModalSubtitulo');
            if (tituloEl) tituloEl.textContent = `${String(dia).padStart(2, '0')}/${String(mes).padStart(2, '0')}/${ano} — ${DOW_PT[dataObj.getDay()]}`;
            if (subtituloEl) subtituloEl.textContent = `Escala ${escalaDef.label}`;

            const vagas = vagasPorEscala[escalaKey];
            const fila = escalasPlantao[escalaKey][iso] || [];
            const conteudoEl = document.getElementById('plantaoDiaModalConteudo');
            if (!conteudoEl) return;
            if (escalaDef.turnos) { conteudoEl.innerHTML = plantaoModalTurnosHTML(escalaDef, iso, fila, vagas); return; }
            const nomesNaFila = fila.map(p => p.nome);
            const disponiveis = getActiveCorretores().filter(n => !nomesNaFila.includes(n));
            const podeAdicionar = fila.length < vagas;

            conteudoEl.innerHTML = `
                <div class="flex flex-col gap-1.5">
                    ${fila.length ? fila.map((pessoa, idx) => `
                        <div class="flex items-center gap-2 bg-slate-950/50 border border-slate-800/70 rounded-lg px-2.5 py-1.5">
                            <span class="${escalaDef.text} font-extrabold text-xs w-6 shrink-0">${idx + 1}º</span>
                            ${plantaoAvatar(pessoa, 'h-6 w-6', 'text-[9px]')}
                            <span class="flex-1 min-w-0 truncate text-sm font-semibold text-slate-200">${pessoa.nome}</span>
                            <button onclick="togglePlantaoConfirmado('${escalaKey}','${iso}',${idx})" class="text-[9px] font-bold px-1.5 py-1 rounded transition shrink-0 ${pessoa.confirmado ? 'bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25' : 'bg-amber-500/15 text-amber-400 hover:bg-amber-500/25'}">${pessoa.confirmado ? 'Confirmado' : 'Aguardando'}</button>
                            <button onclick="moverPlantaoDia('${escalaKey}','${iso}', ${idx}, -1)" ${idx === 0 ? 'disabled' : ''} class="h-7 w-7 shrink-0 rounded text-slate-400 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition"><i class="fa-solid fa-chevron-up text-[10px]"></i></button>
                            <button onclick="moverPlantaoDia('${escalaKey}','${iso}', ${idx}, 1)" ${idx === fila.length - 1 ? 'disabled' : ''} class="h-7 w-7 shrink-0 rounded text-slate-400 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition"><i class="fa-solid fa-chevron-down text-[10px]"></i></button>
                            <button onclick="removerPlantaoDia('${escalaKey}','${iso}', ${idx})" class="h-7 w-7 shrink-0 rounded text-rose-400 hover:text-rose-300 transition"><i class="fa-solid fa-xmark text-[10px]"></i></button>
                        </div>`).join('') : '<p class="text-xs text-slate-500 italic px-1">Nenhum corretor na fila ainda.</p>'}
                </div>
                <p class="text-[10px] text-slate-500 mt-2">${fila.length}/${vagas} vagas preenchidas</p>
                ${podeAdicionar ? plantaoEquipesBotoesHTML(escalaKey, iso, nomesNaFila) : ''}
                ${podeAdicionar ? `
                <div class="flex items-center gap-2 mt-3 pt-3 border-t border-slate-800/60">
                    <select id="plantaoAddSelect" class="flex-1 bg-slate-950 border border-slate-800 text-xs rounded-lg px-2.5 py-2 text-slate-300 outline-none cursor-pointer focus:border-brand-500 transition">
                        <option value="">+ Adicionar corretor à fila...</option>
                        ${disponiveis.map(n => `<option value="${n}">${n}</option>`).join('')}
                    </select>
                    <button onclick="adicionarPlantaoDia('${escalaKey}','${iso}')" class="text-xs font-bold text-white bg-brand-500 hover:bg-brand-600 transition px-3 py-2 rounded-lg shrink-0">Adicionar</button>
                </div>` : `<p class="text-[10px] text-amber-400 mt-3 pt-3 border-t border-slate-800/60 flex items-center gap-1.5"><i class="fa-solid fa-circle-check"></i> Vagas completas pra essa escala nesse dia.</p>`}`;
        }

        // Modal de uma escala com turnos: uma seção por turno (fila própria, vagas próprias, adicionar
        // corretor/equipe naquele turno). Quem foi escalado antes dos turnos existirem aparece em
        // "Sem turno", com botões para mandar pra Manhã ou Tarde.
        const plantaoTurnoDe = p => (p && (p.turno === 'M' || p.turno === 'T')) ? p.turno : '';
        function plantaoModalTurnosHTML(escalaDef, iso, fila, vagas) {
            const escalaKey = escalaDef.key;
            const linha = (pessoa, idx, irmaos) => {
                const pos = irmaos.indexOf(idx);
                return `<div class="flex items-center gap-2 bg-slate-950/50 border border-slate-800/70 rounded-lg px-2.5 py-1.5">
                    <span class="${escalaDef.text} font-extrabold text-xs w-6 shrink-0">${pos + 1}º</span>
                    ${plantaoAvatar(pessoa, 'h-6 w-6', 'text-[9px]')}
                    <span class="flex-1 min-w-0 truncate text-sm font-semibold text-slate-200">${pessoa.nome}</span>
                    ${plantaoTurnoDe(pessoa) ? '' : PLANTAO_TURNOS.map(t => `<button onclick="plantaoDefinirTurno('${escalaKey}','${iso}',${idx},'${t.k}')" class="text-[9px] font-bold px-1.5 py-1 rounded bg-slate-800 ${t.cls} hover:bg-slate-700 shrink-0"><i class="fa-solid ${t.ico} mr-0.5"></i>${t.rot}</button>`).join('')}
                    <button onclick="togglePlantaoConfirmado('${escalaKey}','${iso}',${idx})" class="text-[9px] font-bold px-1.5 py-1 rounded transition shrink-0 ${pessoa.confirmado ? 'bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25' : 'bg-amber-500/15 text-amber-400 hover:bg-amber-500/25'}">${pessoa.confirmado ? 'Confirmado' : 'Aguardando'}</button>
                    <button onclick="moverPlantaoDia('${escalaKey}','${iso}', ${idx}, -1)" ${pos === 0 ? 'disabled' : ''} class="h-7 w-7 shrink-0 rounded text-slate-400 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition"><i class="fa-solid fa-chevron-up text-[10px]"></i></button>
                    <button onclick="moverPlantaoDia('${escalaKey}','${iso}', ${idx}, 1)" ${pos === irmaos.length - 1 ? 'disabled' : ''} class="h-7 w-7 shrink-0 rounded text-slate-400 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition"><i class="fa-solid fa-chevron-down text-[10px]"></i></button>
                    <button onclick="removerPlantaoDia('${escalaKey}','${iso}', ${idx})" class="h-7 w-7 shrink-0 rounded text-rose-400 hover:text-rose-300 transition"><i class="fa-solid fa-xmark text-[10px]"></i></button>
                </div>`;
            };
            const semTurno = fila.map((p, i) => i).filter(i => !plantaoTurnoDe(fila[i]));
            const secoes = PLANTAO_TURNOS.map(t => {
                const idxs = fila.map((p, i) => i).filter(i => plantaoTurnoDe(fila[i]) === t.k);
                const nomesTurno = idxs.map(i => fila[i].nome);
                const disponiveis = getActiveCorretores().filter(n => !nomesTurno.includes(n));
                const pode = idxs.length < vagas;
                return `<div class="rounded-xl border border-slate-800 bg-slate-900/40 p-2.5">
                    <div class="flex items-center justify-between mb-2"><span class="text-xs font-extrabold uppercase tracking-wide ${t.cls}"><i class="fa-solid ${t.ico} mr-1"></i>${t.rot}</span><span class="text-[10px] font-bold text-slate-400">${idxs.length}/${vagas} vagas</span></div>
                    <div class="flex flex-col gap-1.5">${idxs.length ? idxs.map(i => linha(fila[i], i, idxs)).join('') : '<p class="text-xs text-slate-500 italic px-1">Ninguém neste turno ainda.</p>'}</div>
                    ${pode ? plantaoEquipesBotoesHTML(escalaKey, iso, nomesTurno, t.k) : ''}
                    ${pode ? `<div class="flex items-center gap-2 mt-2.5 pt-2.5 border-t border-slate-800/60">
                        <select id="plantaoAddSelect-${t.k}" class="flex-1 bg-slate-950 border border-slate-800 text-xs rounded-lg px-2.5 py-2 text-slate-300 outline-none cursor-pointer focus:border-brand-500 transition">
                            <option value="">+ Adicionar corretor na ${t.rot.toLowerCase()}...</option>
                            ${disponiveis.map(n => `<option value="${n}">${n}</option>`).join('')}
                        </select>
                        <button onclick="adicionarPlantaoDia('${escalaKey}','${iso}','${t.k}')" class="text-xs font-bold text-white bg-brand-500 hover:bg-brand-600 transition px-3 py-2 rounded-lg shrink-0">Adicionar</button>
                    </div>` : `<p class="text-[10px] text-amber-400 mt-2 flex items-center gap-1.5"><i class="fa-solid fa-circle-check"></i> Vagas completas na ${t.rot.toLowerCase()}.</p>`}
                </div>`;
            }).join('');
            return `<div class="flex flex-col gap-3">
                ${semTurno.length ? `<div class="rounded-xl border border-amber-500/30 bg-amber-500/5 p-2.5"><p class="text-[11px] font-bold text-amber-300 mb-2"><i class="fa-solid fa-circle-question mr-1"></i>Sem turno definido — escolha Manhã ou Tarde</p><div class="flex flex-col gap-1.5">${semTurno.map(i => linha(fila[i], i, semTurno)).join('')}</div></div>` : ''}
                ${secoes}</div>`;
        }
        function plantaoDefinirTurno(escalaKey, iso, idx, turno) {
            const fila = escalasPlantao[escalaKey][iso];
            if (!fila || !fila[idx]) return;
            const vagas = vagasPorEscala[escalaKey];
            if (fila.filter(p => plantaoTurnoDe(p) === turno).length >= vagas) { showToast('Vagas completas nesse turno.', true); return; }
            if (fila.some((p, i) => i !== idx && plantaoTurnoDe(p) === turno && p.nome === fila[idx].nome)) { showToast('Essa pessoa já está nesse turno.', true); return; }
            fila[idx].turno = turno;
            saveEscalasPlantao();
            renderPlantaoDiaModalConteudo();
            renderPlantoes();
        }

        function togglePlantaoConfirmado(escalaKey, iso, idx) {
            const fila = escalasPlantao[escalaKey][iso];
            if (!fila || !fila[idx]) return;
            fila[idx].confirmado = !fila[idx].confirmado;
            saveEscalasPlantao();
            renderPlantaoDiaModalConteudo();
            renderPlantoes();
        }

        function adicionarPlantaoDia(escalaKey, iso, turno) {
            const sel = document.getElementById(turno ? `plantaoAddSelect-${turno}` : 'plantaoAddSelect');
            const nome = sel ? sel.value : '';
            if (!nome) return;
            if (!escalasPlantao[escalaKey][iso]) escalasPlantao[escalaKey][iso] = [];
            const fila = escalasPlantao[escalaKey][iso];
            const doTurno = turno ? fila.filter(p => plantaoTurnoDe(p) === turno) : fila;
            if (doTurno.length >= vagasPorEscala[escalaKey]) { showToast(turno ? 'Vagas completas nesse turno.' : 'Vagas completas pra essa escala nesse dia.', true); return; }
            if (!doTurno.some(p => p.nome === nome)) fila.push(turno ? { nome, confirmado: false, turno } : { nome, confirmado: false });
            saveEscalasPlantao();
            renderPlantaoDiaModalConteudo();
            renderPlantoes();
        }

        // ===== EQUIPE NO PLANTÃO (05/11/2026) =====
        // Uma escala pode receber a EQUIPE como um item só ("Equipe BARUC"), ocupando 1 vaga —
        // { nome: 'Equipe BARUC', equipe: 'BARUC', confirmado }. O `nome` já vem pronto pra
        // impressão/resumo/total, que só leem p.nome.
        function plantaoAvatar(pessoa, tam, txt) {
            if (pessoa && pessoa.equipe) return `<span class="${tam} shrink-0 rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-300 inline-flex items-center justify-center"><i class="fa-solid fa-people-group ${txt}"></i></span>`;
            return corretorAvatarInner(pessoa.nome, tam, txt, 'shrink-0');
        }
        function plantaoEquipesBotoesHTML(escalaKey, iso, nomesNaFila, turno) {
            const vistas = new Set();
            // Só as equipes que têm gerente no organograma (as 5 equipes do BI).
            const equipes = (typeof organograma !== 'undefined' ? organograma : []).filter(n => n.role === 'Gerente' && n.equipe).map(n => n.equipe)
                .map(eq => (typeof canonicalRankingTeamName === 'function' && canonicalRankingTeamName(eq)) || eq)
                .filter(eq => { const k = rankingTeamKey(eq); if (!k || vistas.has(k)) return false; vistas.add(k); return true; })
                .sort((a, b) => a.localeCompare(b, 'pt-BR'));
            if (!equipes.length) return '';
            const esc = t => String(t).replace(/'/g, "\\'").replace(/"/g, '&quot;');
            return `<div class="mt-3 pt-3 border-t border-slate-800/60">
                <p class="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5"><i class="fa-solid fa-people-group mr-1"></i>Colocar equipe no plantão</p>
                <div class="flex flex-wrap gap-1.5">${equipes.map(eq => {
                    const ja = nomesNaFila.includes(`Equipe ${eq}`);
                    return `<button type="button" ${ja ? 'disabled' : ''} onclick="adicionarEquipePlantao('${escalaKey}','${iso}','${esc(eq)}'${turno ? `,'${turno}'` : ''})"
                        class="text-[11px] font-bold px-2.5 py-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 disabled:opacity-35 disabled:cursor-not-allowed transition"><i class="fa-solid fa-people-group mr-1 text-[10px]"></i>${eq}${ja ? ' ✓' : ''}</button>`;
                }).join('')}</div></div>`;
        }
        function adicionarEquipePlantao(escalaKey, iso, equipe, turno) {
            if (!escalasPlantao[escalaKey][iso]) escalasPlantao[escalaKey][iso] = [];
            const fila = escalasPlantao[escalaKey][iso];
            const nome = `Equipe ${equipe}`;
            const doTurno = turno ? fila.filter(p => plantaoTurnoDe(p) === turno) : fila;
            if (doTurno.some(p => p.nome === nome)) return;
            if (doTurno.length >= vagasPorEscala[escalaKey]) { showToast(turno ? 'Vagas completas nesse turno.' : 'Vagas completas pra essa escala nesse dia.', true); return; }
            fila.push(turno ? { nome, equipe, confirmado: false, turno } : { nome, equipe, confirmado: false });
            saveEscalasPlantao();
            renderPlantaoDiaModalConteudo();
            renderPlantoes();
        }

        function removerPlantaoDia(escalaKey, iso, idx) {
            const fila = escalasPlantao[escalaKey][iso];
            if (!fila) return;
            fila.splice(idx, 1);
            // Fica [] (não apaga a chave): a gravação na nuvem é com merge, e uma chave apagada
            // NÃO some do Firestore — a última pessoa removida voltava na próxima sincronização.
            saveEscalasPlantao();
            renderPlantaoDiaModalConteudo();
            renderPlantoes();
        }

        function moverPlantaoDia(escalaKey, iso, idx, direcao) {
            const fila = escalasPlantao[escalaKey][iso];
            if (!fila) return;
            // Com turnos, sobe/desce só entre as pessoas do mesmo turno.
            let novoIdx = idx + direcao;
            const def = ESCALAS_PLANTAO_DEF.find(e => e.key === escalaKey);
            if (def && def.turnos) { const t = plantaoTurnoDe(fila[idx]); while (novoIdx >= 0 && novoIdx < fila.length && plantaoTurnoDe(fila[novoIdx]) !== t) novoIdx += direcao; }
            if (novoIdx < 0 || novoIdx >= fila.length) return;
            [fila[idx], fila[novoIdx]] = [fila[novoIdx], fila[idx]];
            saveEscalasPlantao();
            renderPlantaoDiaModalConteudo();
            renderPlantoes();
        }

        // Um bloco de escala dentro da coluna do dia: nome da escala + "X/Y vagas", e uma linha por
        // vaga (preenchida = avatar+nome+status; vazia = "–"). Clicar em qualquer lugar do bloco
        // abre o modal de edição dessa escala nesse dia.
        // Versão "mais visível": avatar e texto maiores, e quando a escala está totalmente vazia
        // mostra um estado grande (ícone + "Sem escala" + travessão) em vez de uma linha "–" por
        // vaga — muito mais fácil de bater o olho e ver quem está de plantão sem precisar abrir o
        // modal.
        // Versão compacta: sem badge de Confirmado/Aguardando na grade (fica só no modal de edição,
        // que continua mostrando/alternando isso normalmente) — ícone da escala num círculo colorido
        // + fração compacta "X/Y" no lugar de "X/Y vagas".
        function plantaoEscalaBlocoHTML(escalaDef, iso) {
            const vagas = vagasPorEscala[escalaDef.key];
            const fila = escalasPlantao[escalaDef.key][iso] || [];
            if (escalaDef.turnos) {
                const pessoaLinha = (pessoa, n) => `<div class="flex items-start gap-1.5 min-w-0"><span class="text-[10px] font-extrabold ${escalaDef.text} w-4 shrink-0 pt-0.5">${n}º</span>${plantaoAvatar(pessoa, 'h-5 w-5', 'text-[8px]')}<span class="text-xs font-semibold text-slate-100 leading-tight break-words">${pessoa.nome}</span></div>`;
                const grupos = PLANTAO_TURNOS.map(t => ({ t, ps: fila.filter(p => plantaoTurnoDe(p) === t.k) }));
                const semTurno = fila.filter(p => !plantaoTurnoDe(p));
                return `
                <div class="px-3 py-2.5 cursor-pointer hover:bg-slate-800/30 transition" onclick="abrirPlantaoDiaModal('${escalaDef.key}', '${iso}')">
                    <div class="flex items-center justify-between mb-1.5">
                        <div class="flex items-center gap-1.5">
                            <div class="h-5 w-5 rounded-full ${escalaDef.bg} flex items-center justify-center shrink-0"><i class="fa-solid ${escalaDef.icon} ${escalaDef.text} text-[9px]"></i></div>
                            <span class="text-[10px] font-extrabold uppercase tracking-wide ${escalaDef.text}">${escalaDef.label}</span>
                        </div>
                        <span class="text-[10px] font-bold text-slate-400">${fila.length}/${vagas * 2}</span>
                    </div>
                    ${semTurno.length ? `<div class="mb-1.5"><p class="text-[9px] font-bold text-amber-300 mb-1"><i class="fa-solid fa-circle-question mr-0.5"></i>Sem turno</p><div class="flex flex-col gap-1">${semTurno.map((p, i) => pessoaLinha(p, i + 1)).join('')}</div></div>` : ''}
                    <div class="flex flex-col gap-1.5">${grupos.map(({ t, ps }) => `<div class="rounded-lg bg-slate-950/40 border border-slate-800/70 px-2 py-1.5">
                        <div class="flex items-center justify-between mb-1"><span class="text-[9px] font-extrabold uppercase tracking-wider ${t.cls}"><i class="fa-solid ${t.ico} mr-1"></i>${t.rot}</span><span class="text-[9px] font-bold text-slate-500">${ps.length}/${vagas}</span></div>
                        ${ps.length ? `<div class="flex flex-col gap-1">${ps.map((p, i) => pessoaLinha(p, i + 1)).join('')}</div>` : '<p class="text-[10px] text-slate-600 italic">Sem escala</p>'}
                    </div>`).join('')}</div>
                </div>`;
            }
            return `
                <div class="px-3 py-2.5 cursor-pointer hover:bg-slate-800/30 transition" onclick="abrirPlantaoDiaModal('${escalaDef.key}', '${iso}')">
                    <div class="flex items-center justify-between mb-2">
                        <div class="flex items-center gap-1.5">
                            <div class="h-5 w-5 rounded-full ${escalaDef.bg} flex items-center justify-center shrink-0">
                                <i class="fa-solid ${escalaDef.icon} ${escalaDef.text} text-[9px]"></i>
                            </div>
                            <span class="text-[10px] font-extrabold uppercase tracking-wide ${escalaDef.text}">${escalaDef.label}</span>
                        </div>
                        <span class="text-[10px] font-bold text-slate-400">${fila.length}/${vagas}</span>
                    </div>
                    ${fila.length ? `
                    <div class="flex flex-col gap-1.5">
                        ${fila.map((pessoa, idx) => `
                            <div class="flex items-start gap-1.5 min-w-0">
                                <span class="text-[10px] font-extrabold ${escalaDef.text} w-4 shrink-0 pt-0.5">${idx + 1}º</span>
                                ${plantaoAvatar(pessoa, 'h-5 w-5', 'text-[8px]')}
                                <span class="text-xs font-semibold text-slate-100 leading-tight break-words">${pessoa.nome}</span>
                            </div>`).join('')}
                    </div>` : `
                    <p class="text-[10px] text-slate-600 italic pl-1">Sem escala</p>`}
                </div>`;
        }

        // Grade semanal (segunda a domingo, mesma convenção do resto do BI) — 7 colunas lado a lado
        // (rola na horizontal em telas estreitas), cada coluna com as 3 escalas empilhadas. Ao lado,
        // uma barra fixa com o resumo de vagas da semana, notas por escala e total de plantonistas.
        // Abaixo da grade, um resumo com quantas vezes cada corretor apareceu em cada escala.
        // IMPRIMIR a escala da semana em foco: monta uma tabela preto-e-branco (escalas × dias) na
        // #plantaoPrintArea e chama window.print() — o CSS @media print esconde o resto e força
        // paisagem. Legenda: ✔ confirmado · ○ aguardando.
        function imprimirPlantao() {
            rebuildEscalasPlantaoDef();
            const ref = new Date(plantaoSemanaRef); ref.setHours(0, 0, 0, 0);
            const dow = ref.getDay();
            const segunda = new Date(ref); segunda.setDate(ref.getDate() - ((dow === 0) ? 6 : (dow - 1)));
            const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
            const DIAS = ['SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB', 'DOM'];
            const dias = Array.from({ length: 7 }, (_, i) => { const d = new Date(segunda); d.setDate(segunda.getDate() + i); return { d, iso: plantaoDataISO(d.getFullYear(), d.getMonth(), d.getDate()), nome: DIAS[i], hoje: d.getTime() === hoje.getTime() }; });
            const domingo = dias[6].d;
            const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            const linhas = ESCALAS_PLANTAO_DEF.map(e => `<tr>
                <td class="pp-escala">${esc(e.label)}<small>${vagasPorEscala[e.key] || 0} vaga(s)/${e.turnos ? 'turno (manhã e tarde)' : 'dia'}</small></td>
                ${dias.map(x => { const fila = (escalasPlantao[e.key] || {})[x.iso] || []; const lista = ps => `<ol>${ps.map(p => `<li class="${p.confirmado ? '' : 'pp-aguard'}">${p.confirmado ? '✔' : '○'} ${esc(p.nome)}</li>`).join('')}</ol>`;
                    if (e.turnos) { const semT = fila.filter(p => !plantaoTurnoDe(p)); return `<td>${semT.length ? lista(semT) : ''}${PLANTAO_TURNOS.map(t => { const ps = fila.filter(p => plantaoTurnoDe(p) === t.k); return `<div class="pp-turno"><b>${t.rot}:</b> ${ps.length ? lista(ps) : '<span class="pp-vazio">—</span>'}</div>`; }).join('')}</td>`; }
                    return `<td>${fila.length ? lista(fila) : '<span class="pp-vazio">—</span>'}</td>`; }).join('')}
            </tr>`).join('');
            const infos = ESCALAS_PLANTAO_DEF.filter(e => (plantaoInfoEscala[e.key] || '').trim()).map(e => `<div class="pp-bloco"><h3>${esc(e.label)}</h3>${(plantaoInfoEscala[e.key] || '').split('\n').filter(l => l.trim()).map(l => `<p>${esc(l.trim().replace(/^(➡️|➡|→|->|=>)\s*/, '→ '))}</p>`).join('')}</div>`).join('');
            const area = document.getElementById('plantaoPrintArea');
            area.innerHTML = `
                <p class="pp-titulo">AUDAZ — Escala de Plantão</p>
                <p class="pp-sub">Semana de ${formatDate(segunda)} a ${formatDate(domingo)} · impresso em ${formatDate(hoje)} · ✔ confirmado · ○ aguardando confirmação</p>
                <table>
                    <thead><tr><th>Escala</th>${dias.map(x => `<th class="${x.hoje ? 'pp-hoje' : ''}">${x.nome} ${String(x.d.getDate()).padStart(2, '0')}/${String(x.d.getMonth() + 1).padStart(2, '0')}${x.hoje ? ' (hoje)' : ''}</th>`).join('')}</tr></thead>
                    <tbody>${linhas}</tbody>
                </table>
                ${infos ? `<div class="pp-info"><h3>Informações importantes</h3>${infos}</div>` : ''}
                <p class="pp-rodape">AUDAZ BI · Plantões · gerado automaticamente</p>`;
            area.classList.remove('hidden');
            const limpar = () => { area.classList.add('hidden'); window.removeEventListener('afterprint', limpar); };
            window.addEventListener('afterprint', limpar);
            setTimeout(() => window.print(), 50);
        }

        function renderPlantoes() {
            rebuildEscalasPlantaoDef();
            const ref = new Date(plantaoSemanaRef); ref.setHours(0, 0, 0, 0);
            const dow = ref.getDay();
            const desdeSegunda = (dow === 0) ? 6 : (dow - 1);
            const segunda = new Date(ref); segunda.setDate(ref.getDate() - desdeSegunda);
            const domingo = new Date(segunda); domingo.setDate(segunda.getDate() + 6);
            const labelEl = document.getElementById('plantaoSemanaLabel');
            if (labelEl) labelEl.textContent = `${formatDate(segunda)} a ${formatDate(domingo)}`;

            const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
            const DIAS_NOMES = ['SEGUNDA', 'TERÇA', 'QUARTA', 'QUINTA', 'SEXTA', 'SÁBADO', 'DOMINGO'];

            const gridEl = document.getElementById('plantoesSemanaGrid');
            if (gridEl) {
                gridEl.innerHTML = Array.from({ length: 7 }, (_, i) => {
                    const dataObj = new Date(segunda); dataObj.setDate(segunda.getDate() + i);
                    const iso = plantaoDataISO(dataObj.getFullYear(), dataObj.getMonth(), dataObj.getDate());
                    const ehHoje = dataObj.getTime() === hoje.getTime();
                    return `
                        <div class="bg-slate-900/40 rounded-2xl border-2 ${ehHoje ? 'border-brand-500' : 'border-slate-800'} flex flex-col overflow-hidden">
                            <div class="px-3 py-2 border-b border-slate-800/70 flex items-center justify-between">
                                <div>
                                    <p class="text-xs font-extrabold ${ehHoje ? 'text-brand-400' : 'text-slate-200'} uppercase tracking-wide">${DIAS_NOMES[i]}</p>
                                    <p class="text-[10px] text-slate-500">${String(dataObj.getDate()).padStart(2, '0')}/${String(dataObj.getMonth() + 1).padStart(2, '0')}</p>
                                </div>
                                ${ehHoje
                                    ? '<span class="text-[9px] font-extrabold text-white bg-brand-500 px-2 py-0.5 rounded-full shrink-0">HOJE</span>'
                                    : '<i class="fa-regular fa-calendar text-slate-600 text-sm"></i>'}
                            </div>
                            <div class="flex-1 flex flex-col divide-y divide-slate-800/60">
                                ${ESCALAS_PLANTAO_DEF.map(e => plantaoEscalaBlocoHTML(e, iso)).join('')}
                            </div>
                        </div>`;
                }).join('');
            }

            renderPlantaoTotalPlantonistas(segunda);
            renderPlantaoInfoEscala();
            renderPlantaoResumoSemana(segunda);
        }

        // Barra lateral "Total de Plantonistas": corretores distintos escalados em QUALQUER escala,
        // em QUALQUER dia da semana exibida.
        function renderPlantaoTotalPlantonistas(segunda) {
            const el = document.getElementById('plantaoTotalPlantonistas');
            if (!el) return;
            const nomes = new Set();
            for (let i = 0; i < 7; i++) {
                const d = new Date(segunda); d.setDate(segunda.getDate() + i);
                const iso = plantaoDataISO(d.getFullYear(), d.getMonth(), d.getDate());
                ESCALAS_PLANTAO_DEF.forEach(e => (escalasPlantao[e.key][iso] || []).forEach(p => nomes.add(p.nome)));
            }
            el.textContent = nomes.size;
        }

        // Quantas vezes cada corretor apareceu em cada escala NA SEMANA exibida (segunda a domingo)
        // — conta toda entrada na fila, independente de estar Confirmado ou Aguardando. Só lista
        // quem apareceu pelo menos 1 vez, pra não poluir com uma lista de zeros.
        function renderPlantaoResumoSemana(segunda) {
            const tableEl = document.getElementById('plantaoResumoSemanaTable');
            if (!tableEl) return;
            const contagem = {};
            for (let i = 0; i < 7; i++) {
                const d = new Date(segunda); d.setDate(segunda.getDate() + i);
                const iso = plantaoDataISO(d.getFullYear(), d.getMonth(), d.getDate());
                ESCALAS_PLANTAO_DEF.forEach(e => {
                    const fila = escalasPlantao[e.key][iso] || [];
                    fila.forEach(pessoa => {
                        if (!contagem[pessoa.nome]) { contagem[pessoa.nome] = {}; ESCALAS_PLANTAO_DEF.forEach(x => { contagem[pessoa.nome][x.key] = 0; }); }
                        contagem[pessoa.nome][e.key]++;
                    });
                });
            }
            const nomes = Object.keys(contagem).sort((a, b) => {
                const totalA = ESCALAS_PLANTAO_DEF.reduce((s, e) => s + (contagem[a][e.key] || 0), 0);
                const totalB = ESCALAS_PLANTAO_DEF.reduce((s, e) => s + (contagem[b][e.key] || 0), 0);
                return totalB - totalA || a.localeCompare(b, 'pt-BR');
            });
            if (!nomes.length) {
                tableEl.innerHTML = '<tr><td class="text-xs text-slate-500 italic py-4">Ninguém escalado nessa semana ainda.</td></tr>';
                return;
            }
            const head = `<thead><tr class="border-b border-slate-800">
                <th class="text-left py-2 pr-3 text-slate-500 text-[10px] uppercase font-bold tracking-wide">Corretor</th>
                ${ESCALAS_PLANTAO_DEF.map(e => `<th class="text-center py-2 px-3 ${e.text} text-[10px] uppercase font-bold tracking-wide">${e.label}</th>`).join('')}
                <th class="text-center py-2 pl-3 text-slate-300 text-[10px] uppercase font-bold tracking-wide">Total</th>
            </tr></thead>`;
            const body = nomes.map(nome => {
                const c = contagem[nome];
                const total = ESCALAS_PLANTAO_DEF.reduce((s, e) => s + (c[e.key] || 0), 0);
                return `
                    <tr class="border-b border-slate-800/50">
                        <td class="py-2.5 pr-3">
                            <div class="flex items-center gap-2 min-w-0">
                                ${corretorAvatarInner(nome, 'h-7 w-7', 'text-[9px]', 'shrink-0')}
                                <span class="text-sm font-semibold text-slate-200 truncate">${nome}</span>
                            </div>
                        </td>
                        ${ESCALAS_PLANTAO_DEF.map(e => `<td class="text-center py-2.5 px-3 font-bold ${c[e.key] ? e.text : 'text-slate-700'}">${c[e.key] || 0}</td>`).join('')}
                        <td class="text-center py-2.5 pl-3 font-extrabold text-slate-100">${total}</td>
                    </tr>`;
            }).join('');
            tableEl.innerHTML = head + `<tbody>${body}</tbody>`;
        }

        // Oculta / mostra a barra lateral (mais espaço para o painel). Persiste no navegador.
        function toggleSidebar() {
            const sb = document.getElementById('sidebar');
            if (!sb) return;
            const hide = sb.style.display !== 'none';
            sb.style.display = hide ? 'none' : ''; // inline vence o conflito hidden x flex
            saveLocalSetting(`${appId}-sidebar-hidden`, hide ? '1' : '0');
        }

        // Boot: painel é PÚBLICO. Firebase entra só para ler configs e permitir edição via senha de admin.
        window.onload = function() { initFirebaseAdmin(); };

        function bootApp() {
            restoreRefreshRate();
            loadCorretorRoster();
            loadOrganograma();
            loadMetasMensais();
            loadRankingsMetas();
            loadMetasPorCorretor();
            loadMetasPorEquipe();
            loadMesesComerciais();
            loadEscalasPlantao();
            loadVagasPorEscala();
            loadPlantaoInfoEscala();
            loadPlantaoEscalasCfg();
            loadIpcMesesCustom();
            // TV bootando direto na Tela: abra o BI com ?tela=1 ou #tela e ele já entra no modo
            // de exibição (os dados chegam depois e o applyFilters redesenha a Tela sozinho).
            try {
                const qs = new URLSearchParams(location.search);
                if (typeof iniciarCofresDiretor === 'function' && !new URLSearchParams(location.search).get('g')) iniciarCofresDiretor(); // diretor: mantém os cofres dos links
                if (typeof iniciarIntegracao === 'function' && !new URLSearchParams(location.search).get('g')) iniciarIntegracao(); // diretor: processa a fila da Integração Salesforce
                if (typeof iniciarLinkGerente === 'function' && iniciarLinkGerente()) switchView('organograma');
                else if (qs.get('tela') === '1' || location.hash === '#tela') setTimeout(() => switchView('tela'), 0);
                else { visaoInicialAutomatica = !isDiretor; switchView('visao'); }
            } catch (e) {}
            // Celular/tablet (12/10/2026): a barra lateral ocupava a 1ª tela inteira e empurrava o
            // "estou batendo?" pra baixo — agora começa escondida em telas < 1024px (abre no ☰),
            // a menos que a pessoa tenha escolhido deixá-la aberta neste aparelho.
            // Mesmo motivo: no celular os filtros começam recolhidos (botão "Mostrar filtros" abre).
            if (window.innerWidth < 1024 && !filtersBodyHidden) toggleFiltersBody();
            const sidebarPref = localStorage.getItem(`${appId}-sidebar-hidden`);
            if (sidebarPref === '1' || (sidebarPref === null && window.innerWidth < 1024)) {
                const sb = document.getElementById('sidebar');
                if (sb) sb.style.display = 'none';
            }
            const savedVendasMode = localStorage.getItem(`${appId}-vendas-mode`);
            if (savedVendasMode === 'gerais' || savedVendasMode === 'finalizadas') vendasMode = savedVendasMode;
            updateVendasModeUI();
            const savedUrl = localStorage.getItem(`${appId}-gsheets-url`) || googleSheetsUrl;
            if (savedUrl) {
                googleSheetsUrl = savedUrl;
                renderSheetUrlField();
                fetchFromGoogleSheets(savedUrl);
            } else {
                showEmptyState();
            }
            // Agenda de Visitas é opcional — só busca se o diretor já tiver configurado o link.
            const savedAgendaUrl = localStorage.getItem(`${appId}-agenda-gsheets-url`) || agendaGsheetsUrl;
            if (savedAgendaUrl) {
                agendaGsheetsUrl = savedAgendaUrl;
                renderSheetUrlField();
                fetchAgendaFromGoogleSheets(savedAgendaUrl);
            }
            // Prospecção não tem link — só carrega os CSVs (um por mês comercial) salvos
            // localmente (o Firestore também pode trazer meses mais novos depois, via applyCloudSettings).
            try {
                const savedProspeccaoPorMes = JSON.parse(localStorage.getItem(`${appId}-prospeccao-por-mes`) || '{}');
                Object.values(savedProspeccaoPorMes).forEach(csvText => applyProspeccaoCsvText(csvText, { silent: true }));
            } catch (e) { console.warn(e); }
            renderProspeccaoMesesList();
        }

        // ================= FIREBASE: LOGIN + SINCRONIZAÇÃO DE CONFIGURAÇÕES =================
        // Dados continuam vindo do Google Sheets. O Firebase guarda apenas as CONFIGURAÇÕES
        // compartilhadas (corretores ativos/inativos, metas, modo, URL) e exige login.
        const firebaseConfig = {
            apiKey: "AIzaSyC5aXpCt-bCN5wr_DfPBAhxOCJy8LDTKWo",
            authDomain: "audazbi.firebaseapp.com",
            projectId: "audazbi",
            storageBucket: "audazbi.firebasestorage.app",
            messagingSenderId: "754247262325",
            appId: "1:754247262325:web:695e1e308f464eb7e4583c",
            measurementId: "G-YPSG2D1WXV"
        };
        let fbDb = null, cloudUnsub = null, appBooted = false, applyingCloud = false;
        let isDiretor = false; // true só depois de login via Firebase Auth — controla quem pode editar

        function initFirebaseAdmin() {
            if (typeof firebase === 'undefined' || !firebase.initializeApp) {
                console.warn('Firebase indisponível — abrindo sem sincronização.');
                if (!appBooted) { appBooted = true; bootApp(); }
                return;
            }
            try {
                if (!firebase.apps || !firebase.apps.length) firebase.initializeApp(firebaseConfig);
                fbDb = firebase.firestore();
                if (firebase.auth) {
                    firebase.auth().onAuthStateChanged(function (user) {
                        isDiretor = !!user;
                        updateAuthUI(user);
                        const navVisao = document.getElementById('navLinkVisao');
                        if (navVisao) navVisao.style.display = user ? '' : 'none';
                        const navPresenca = document.getElementById('navLinkPresenca');
                        if (navPresenca) navPresenca.style.display = user && !(typeof linkGerente !== 'undefined' && linkGerente) ? '' : 'none';
                        if (typeof iniciarPresencaNuvem === 'function') iniciarPresencaNuvem(user);
                        if (appBooted) {
                            if (typeof linkGerente !== 'undefined' && linkGerente) { if (activeView === 'organograma') renderOrganograma(); }
                            else if (user && activeView === 'organograma' && visaoInicialAutomatica) switchView('visao');
                            else if (!user && (activeView === 'visao' || activeView === 'presenca')) switchView('organograma');
                            else if (activeView === 'presenca') renderPresenca();
                            else if (activeView === 'organograma') renderOrganograma();
                        }
                        iniciarContatosNuvem(user);
                        startAnalisesObsSync(user);
                        startAnalisesNotasSync(user);
                        if (typeof iniciarDadosCorretoresNuvem === 'function') iniciarDadosCorretoresNuvem(user);
                        startProspeccaoSync();
                        if (user) migrarProspeccaoLegado();
                        else setProspeccaoNuvemStatus('ok');
                    });
                }
            } catch (e) {
                console.warn('Erro ao iniciar Firebase:', e);
                if (!appBooted) { appBooted = true; bootApp(); }
                return;
            }
            // Lê as configurações compartilhadas do banco e abre o painel.
            startProspeccaoSync();
            startAgendaSfSync();
            startAnalisesSfSync();
            startAnalisesManualSync();
            startAgendaConfereSync();
            startCloudSync().then(function () {
                if (!appBooted) { appBooted = true; bootApp(); }
            });
        }

        // ===== LOGIN DE DIRETOR (Firebase Auth) =====
        // O painel é público pra visualização; só quem faz login consegue editar
        // (metas, corretores, planilha, etc.) — controlado pelas regras do Firestore + isDiretor.
        function toggleAuthModal() {
            const m = document.getElementById('authModal');
            m.classList.toggle('hidden');
            if (!m.classList.contains('hidden')) {
                const errorEl = document.getElementById('authErrorMsg');
                errorEl.classList.add('hidden');
                errorEl.textContent = '';
                const user = firebase.auth && firebase.auth().currentUser;
                document.getElementById('authLoginForm').classList.toggle('hidden', !!user);
                document.getElementById('authLoggedInView').classList.toggle('hidden', !user);
                if (user) document.getElementById('authLoggedEmail').textContent = user.email;
            }
        }

        function doAuthLogin() {
            const email = document.getElementById('authEmailInput').value.trim();
            const senha = document.getElementById('authPasswordInput').value;
            const errorEl = document.getElementById('authErrorMsg');
            errorEl.classList.add('hidden');
            if (!email || !senha) {
                errorEl.textContent = 'Preencha e-mail e senha.';
                errorEl.classList.remove('hidden');
                return;
            }
            const btn = document.getElementById('authLoginBtn');
            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Entrando...';
            firebase.auth().signInWithEmailAndPassword(email, senha)
                .then(function () {
                    document.getElementById('authPasswordInput').value = '';
                    toggleAuthModal();
                    showToast('Login feito — agora você pode editar o painel.');
                })
                .catch(function (err) {
                    console.warn('Erro de login:', err);
                    errorEl.textContent = 'E-mail ou senha incorretos.';
                    errorEl.classList.remove('hidden');
                })
                .finally(function () {
                    btn.disabled = false;
                    btn.innerHTML = '<i class="fa-solid fa-right-to-bracket"></i> Entrar';
                });
        }

        function doAuthLogout() {
            firebase.auth().signOut().then(function () {
                toggleAuthModal();
                showToast('Você saiu — o painel continua visível, mas a edição foi bloqueada.');
            });
        }

        // Mostra/esconde os controles de edição conforme o login. A visualização nunca é afetada.
        function updateAuthUI(user) {
            const nameEl = document.getElementById('authStatusName');
            const roleEl = document.getElementById('authStatusRole');
            const iconEl = document.getElementById('authAvatarIcon');
            const btnEl = document.getElementById('authActionBtn');
            if (user) {
                nameEl.textContent = 'Diretoria Executiva';
                roleEl.textContent = 'Acesso Administrativo';
                iconEl.className = 'fa-solid fa-user-tie text-brand-400';
                btnEl.title = 'Sair da conta';
                btnEl.innerHTML = '<i class="fa-solid fa-right-from-bracket text-xs"></i>';
                btnEl.onclick = doAuthLogout;
            } else {
                nameEl.textContent = 'Visitante';
                roleEl.textContent = 'Somente leitura';
                iconEl.className = 'fa-solid fa-user text-slate-300';
                btnEl.title = 'Entrar como diretor';
                btnEl.innerHTML = '<i class="fa-solid fa-right-to-bracket text-xs"></i>';
                btnEl.onclick = toggleAuthModal;
            }
            // Botão de acesso diretor no topo — sempre visível, mesmo com a sidebar oculta.
            const headerBtn = document.getElementById('headerAuthBtn');
            const headerIcon = document.getElementById('headerAuthIcon');
            const headerLabel = document.getElementById('headerAuthLabel');
            if (headerBtn && headerIcon && headerLabel) {
                if (user) {
                    headerBtn.title = 'Diretor conectado — clique para sair';
                    headerBtn.classList.add('border-brand-500/40', 'text-brand-400', 'bg-brand-500/10');
                    headerIcon.className = 'fa-solid fa-user-tie text-xs';
                    headerLabel.textContent = 'Diretor Conectado';
                } else {
                    headerBtn.title = 'Entrar como diretor';
                    headerBtn.classList.remove('border-brand-500/40', 'text-brand-400', 'bg-brand-500/10');
                    headerIcon.className = 'fa-solid fa-user-shield text-xs';
                    headerLabel.textContent = 'Acesso Diretor';
                }
            }
            document.querySelectorAll('.diretor-only').forEach(function (el) {
                el.style.display = user ? '' : 'none';
            });
            document.querySelectorAll('.diretor-locked').forEach(function (el) {
                el.disabled = !user;
                el.classList.toggle('opacity-40', !user);
                el.classList.toggle('cursor-not-allowed', !user);
                if (!user) el.title = 'Entre como diretor pra editar';
            });
            renderSheetUrlField();
        }

        function startCloudSync() {
            return new Promise(function (resolve) {
                if (!fbDb) { resolve(); return; }
                let first = true;
                try {
                    cloudUnsub = fbDb.collection('config').doc('settings').onSnapshot(function (snap) {
                        if (snap.exists) {
                            applyCloudSettings(snap.data());
                        } else if (first) {
                            setTimeout(pushCloudSettings, 1500); // doc ainda não existe: semeia com o local
                        }
                        if (first) { first = false; resolve(); }
                        else if (appBooted) { reRenderAfterSettings(); }
                    }, function (err) { console.warn('Firestore snapshot erro:', err); if (first) { first = false; resolve(); } });
                } catch (e) { console.warn(e); resolve(); }
            });
        }

        function applyCloudSettings(data) {
            if (!data) return;
            applyingCloud = true;
            try {
                if (Array.isArray(data.orgChart)) { organograma = data.orgChart; saveLocalSetting(`${appId}-organograma`, JSON.stringify(organograma)); if (typeof dataset !== 'undefined') aplicarNomesEquipesOrganograma(dataset); }
                if (Array.isArray(data.corretoresAdded)) { addedCorretores = data.corretoresAdded; saveLocalSetting(`${appId}-corretores-added`, JSON.stringify(addedCorretores)); }
                if (Array.isArray(data.corretoresInactive)) { inactiveCorretores = data.corretoresInactive; saveLocalSetting(`${appId}-corretores-inactive`, JSON.stringify(inactiveCorretores)); }
                if (data.corretorFotos && typeof data.corretorFotos === 'object') { corretorFotos = data.corretorFotos; saveLocalSetting(`${appId}-corretor-fotos`, JSON.stringify(corretorFotos)); preloadAllCorretorFotos(); }
                if (data.metasMensais && typeof data.metasMensais === 'object') { metasMensais = Object.assign({ vgv: 5000000, vendas: 20, analises: 100, aprovacoes: 60, prospeccao: 0, agendamentos: 0, compareceu: 0 }, data.metasMensais); saveLocalSetting(`${appId}-metas-mensais`, JSON.stringify(metasMensais)); }
                if (data.rankingsMetas && typeof data.rankingsMetas === 'object') { rankingsMetas = data.rankingsMetas; saveLocalSetting(`${appId}-rankings-metas`, JSON.stringify(rankingsMetas)); }
                if (data.metasPorCorretor && typeof data.metasPorCorretor === 'object') { metasPorCorretor = data.metasPorCorretor; saveLocalSetting(`${appId}-metas-corretor`, JSON.stringify(metasPorCorretor)); if (typeof reaplicarMetasPendentesGerente === 'function') reaplicarMetasPendentesGerente(); }
                if (data.metasPorEquipe && typeof data.metasPorEquipe === 'object') { metasPorEquipe = data.metasPorEquipe; saveLocalSetting(`${appId}-metas-equipe`, JSON.stringify(metasPorEquipe)); }
                if (data.vendasMode === 'gerais' || data.vendasMode === 'finalizadas') { vendasMode = data.vendasMode; saveLocalSetting(`${appId}-vendas-mode`, vendasMode); }
                if (typeof data.gsheetsUrl === 'string' && data.gsheetsUrl) { googleSheetsUrl = data.gsheetsUrl; saveLocalSetting(`${appId}-gsheets-url`, googleSheetsUrl); }
                if (typeof data.agendaGsheetsUrl === 'string' && data.agendaGsheetsUrl) { agendaGsheetsUrl = data.agendaGsheetsUrl; saveLocalSetting(`${appId}-agenda-gsheets-url`, agendaGsheetsUrl); }
                if (Array.isArray(data.mesesComerciais)) { mesesComerciais = data.mesesComerciais; saveLocalSetting(`${appId}-meses-comerciais`, JSON.stringify(mesesComerciais)); }
                if (data.escalasPlantao && typeof data.escalasPlantao === 'object') { escalasPlantao = Object.assign({ diamond: {}, roleta: {}, represados: {} }, data.escalasPlantao); saveLocalSetting(`${appId}-escalas-plantao`, JSON.stringify(escalasPlantao)); }
                if (data.vagasPorEscala && typeof data.vagasPorEscala === 'object') { vagasPorEscala = Object.assign({ diamond: 3, roleta: 2, represados: 1 }, data.vagasPorEscala); saveLocalSetting(`${appId}-vagas-por-escala`, JSON.stringify(vagasPorEscala)); }
                if (data.plantaoInfoEscala && typeof data.plantaoInfoEscala === 'object') { plantaoInfoEscala = Object.assign({ diamond: '', roleta: '', represados: '' }, data.plantaoInfoEscala); saveLocalSetting(`${appId}-plantao-info-escala`, JSON.stringify(plantaoInfoEscala)); }
                if (Array.isArray(data.sistemasCorretor) && data.sistemasCorretor.length) { definirSistemasCorretor(data.sistemasCorretor); saveLocalSetting(`${appId}-sistemas-corretor`, JSON.stringify(SISTEMAS_CORRETOR)); }
                if (Array.isArray(data.plantaoEscalas) && data.plantaoEscalas.length) { plantaoEscalasCfg = data.plantaoEscalas.filter(e => e && e.key).map(plantaoCfgLimpa); saveLocalSetting(`${appId}-plantao-escalas`, JSON.stringify(plantaoEscalasCfg)); }
                rebuildEscalasPlantaoDef();
                // Prospecção: o campo antigo (antes de cada mês ter documento próprio) só vale
                // enquanto existir — ver aplicarProspeccaoNuvem / migrarProspeccaoLegado.
                prospeccaoLegadoNuvem = (data.prospeccaoPorMes && typeof data.prospeccaoPorMes === 'object' && Object.keys(data.prospeccaoPorMes).length) ? data.prospeccaoPorMes : null;
                prospeccaoLegadoLido = true;
                aplicarProspeccaoNuvem();
                if (prospeccaoLegadoNuvem && isDiretor) migrarProspeccaoLegado();
            } catch (e) { console.warn(e); }
            applyingCloud = false;
        }

        function reRenderAfterSettings() {
            try {
                updateVendasModeUI();
                renderSheetUrlField();
                if (typeof renderOrganograma === 'function') renderOrganograma();
                if (typeof applyFilters === 'function' && dataset && dataset.length) applyFilters();
            } catch (e) {}
        }

        // Mostra o link real da planilha só pro diretor logado; pra qualquer outro visitante,
        // mascara o miolo do link (que identifica a planilha) — assim quem abrir o DevTools e
        // inspecionar o campo (mesmo com o botão de editar desabilitado) não leva o link pronto.
        function renderSheetUrlField() {
            const inp = document.getElementById('sheetUrlInput');
            if (inp) {
                if (isDiretor) {
                    inp.value = googleSheetsUrl || '';
                } else if (googleSheetsUrl) {
                    const u = googleSheetsUrl;
                    inp.value = u.length > 40 ? `${u.slice(0, 24)}••••••••••••••••••••${u.slice(-10)}` : '••••••••••••••••••••';
                } else {
                    inp.value = '';
                }
            }
            // Mesma mitigação de exposição do link, pro CSV da Agenda de Visitas.
            const inpAgenda = document.getElementById('agendaSheetUrlInput');
            if (inpAgenda) {
                if (isDiretor) {
                    inpAgenda.value = agendaGsheetsUrl || '';
                } else if (agendaGsheetsUrl) {
                    const u = agendaGsheetsUrl;
                    inpAgenda.value = u.length > 40 ? `${u.slice(0, 24)}••••••••••••••••••••${u.slice(-10)}` : '••••••••••••••••••••';
                } else {
                    inpAgenda.value = '';
                }
            }
        }

        let cloudSettingsSaveTimer = null;
        let cloudSettingsSaveQueue = Promise.resolve();

        function updateSettingsSyncStatus(state, message) {
            const container = document.getElementById('settingsSyncStatusContainer');
            const indicator = document.getElementById('settingsSyncIndicator');
            const text = document.getElementById('settingsSyncStatusText');
            if (!container || !indicator || !text) return;
            container.classList.remove('hidden');
            const styles = {
                saving: ['bg-amber-400 animate-pulse', 'text-amber-300'],
                saved: ['bg-emerald-400', 'text-emerald-300'],
                local: ['bg-amber-400', 'text-amber-300'],
                error: ['bg-rose-400 animate-pulse', 'text-rose-300']
            };
            const [dotClass, textClass] = styles[state] || styles.local;
            indicator.className = `h-1.5 w-1.5 rounded-full shrink-0 ${dotClass}`;
            text.className = `font-medium truncate ${textClass}`;
            text.textContent = message;
            container.title = message;
        }

        // Persiste as configurações no navegador e, quando o diretor está autenticado,
        // sincroniza uma única gravação após pequenas sequências de alterações.
        function pushCloudSettings() {
            if (applyingCloud) return;
            if (!fbDb) {
                updateSettingsSyncStatus('local', 'Configurações salvas só neste navegador · Firebase indisponível');
                return;
            }
            // A interface restringe edição a diretores, mas deixa explícito quando uma gravação
            // local não foi enviada para outros dispositivos.
            if (!isDiretor) {
                updateSettingsSyncStatus('local', 'Alteração local · entre como diretor para sincronizar');
                return;
            }

            clearTimeout(cloudSettingsSaveTimer);
            updateSettingsSyncStatus('saving', 'Sincronizando configurações…');
            cloudSettingsSaveTimer = setTimeout(() => {
                cloudSettingsSaveQueue = cloudSettingsSaveQueue.catch(() => {}).then(async () => {
                    try {
                        const payload = {
                            orgChart: organograma,
                            corretoresAdded: addedCorretores,
                            corretoresInactive: inactiveCorretores,
                            corretorFotos: corretorFotos,
                            metasMensais: metasMensais,
                            rankingsMetas: rankingsMetas,
                            metasPorCorretor: metasPorCorretor,
                            metasPorEquipe: metasPorEquipe,
                            vendasMode: vendasMode,
                            gsheetsUrl: googleSheetsUrl,
                            agendaGsheetsUrl: agendaGsheetsUrl,
                            mesesComerciais: mesesComerciais,
                            escalasPlantao: escalasPlantao,
                            vagasPorEscala: vagasPorEscala,
                            plantaoInfoEscala: plantaoInfoEscala,
                            plantaoEscalas: plantaoEscalasCfg,
                            sistemasCorretor: SISTEMAS_CORRETOR,
                            _updatedAt: Date.now()
                        };
                        // A Prospecção NÃO vai aqui: cada mês tem documento próprio (enviarProspeccaoNuvem).
                        await fbDb.collection('config').doc('settings').set(payload, { merge: true });
                        const savedMessage = `Configurações sincronizadas às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
                        updateSettingsSyncStatus('saved', savedMessage);
                        if (window.matchMedia && window.matchMedia('(max-width: 1279px)').matches) showToast(savedMessage);
                    } catch (error) {
                        console.warn('Falha ao salvar na nuvem:', error);
                        updateSettingsSyncStatus('error', 'Falha ao sincronizar configurações · alterações permanecem neste navegador');
                        showToast('Falha ao sincronizar configurações. As alterações continuam neste navegador.', true);
                    }
                });
            }, 350);
        }


        function useMockData() {
            esconderBootLoading();
            if (typeof zerarAnalisesExcluidas === 'function') zerarAnalisesExcluidas();
            dataset = generateMockData();
            isMockDataActive = true;
            document.getElementById('sourceBadge').innerHTML = `<span class="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse"></span> DEMO`;
            document.getElementById('sourceBadge').className = "px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-500 flex items-center gap-1";
            
            showToast("Dados de Demonstração (Ano de 2026) carregados com sucesso!");
            document.getElementById('connectionModal').classList.add('hidden');
            
            processData();
            startAutoRefreshTimer(); // Inicializa motor de sync
        }

        function toggleConnectionModal() {
            const modal = document.getElementById('connectionModal');
            modal.classList.toggle('hidden');
        }

        function connectGoogleSheets() {
            const urlInput = document.getElementById('sheetUrlInput').value.trim();
            if (!urlInput) {
                showToast("Por favor, insira um link de publicação válido.", true);
                return;
            }

            googleSheetsUrl = urlInput;
            saveLocalSetting(`${appId}-gsheets-url`, urlInput);
            pushCloudSettings();
            fetchFromGoogleSheets(urlInput);
        }

        function processSheetCSV(csvText) {
            const results = Papa.parse(csvText, { header: true, skipEmptyLines: true });
            if (!results.data || results.data.length === 0 || results.data[0].ID === undefined) {
                showToast("Erro: estrutura de colunas inválida.", true);
                showEmptyState();
                return;
            }
            applyParsedRows(results.data);
        }

        // Anexa um parâmetro único para furar o cache do navegador/Google (dados sempre frescos)
        function cacheBust(url) {
            const sep = url.includes('?') ? '&' : '?';
            return `${url}${sep}_cb=${Date.now()}`;
        }

        function fetchFromGoogleSheets(url) {
            showToast("Sincronizando com o Google Sheets...");

            // Método 1: PapaParse download direto (com cache-buster)
            Papa.parse(cacheBust(url), {
                download: true,
                header: true,
                skipEmptyLines: true,
                complete: function(results) {
                    if (results.data && results.data.length > 0 && results.data[0].ID !== undefined) {
                        applyParsedRows(results.data);
                    } else {
                        tryProxyFetch(url);
                    }
                },
                error: function(err) {
                    console.warn("PapaParse direto falhou, tentando proxy...", err);
                    tryProxyFetch(url);
                }
            });
        }

        // PADRONIZAÇÃO DE NOMES (12/10/2026): a planilha tem a mesma construtora/empreendimento
        // digitada de jeitos diferentes ("CASAS MANAGER"/"CASAS MENAGER", "AVULSO"/"avulso",
        // "VITORIA EUSEBIO"/"VITÓRIA EUSÉBIO"), o que dividia os números nos filtros e rankings.
        // Aqui (só na leitura — a planilha não é alterada) tudo vira MAIÚSCULO, espaços extras somem,
        // variações só de acento/maiúscula se juntam (vence a grafia mais usada; empate → a com
        // acento) e alguns erros de digitação conhecidos são corrigidos em NOMES_ALIAS.
        const NOMES_ALIAS = { 'CASAS MENAGER': 'CASAS MANAGER', 'AVULSON': 'AVULSO' };
        const semAcento = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        function padronizarNomesCadastro(rows) {
            alinharMesesComerciaisPorData(rows);
            aplicarNomesEquipesOrganograma(rows);
            ['Construtora', 'Empreendimento'].forEach(campo => {
                const limpo = v => {
                    let t = String(v).replace(/\s+/g, ' ').trim().toLocaleUpperCase('pt-BR');
                    t = t.replace(/([A-ZÀ-Ý])(\d)$/, '$1 $2'); // "VILLE DE LISBOA4" → "VILLE DE LISBOA 4"
                    return NOMES_ALIAS[semAcento(t)] || t;
                };
                const contagem = {};
                rows.forEach(r => {
                    if (!r[campo]) return;
                    const t = limpo(r[campo]); const k = semAcento(t);
                    (contagem[k] = contagem[k] || {})[t] = (contagem[k][t] || 0) + 1;
                });
                const escolhido = {};
                Object.keys(contagem).forEach(k => {
                    escolhido[k] = Object.entries(contagem[k]).sort((a, b) => (b[1] - a[1]) || (semAcento(a[0]) === a[0]) - (semAcento(b[0]) === b[0]) || a[0].localeCompare(b[0]))[0][0];
                });
                rows.forEach(r => { if (r[campo]) r[campo] = escolhido[semAcento(limpo(r[campo]))]; });
            });
            return rows;
        }

        function esconderBootLoading() {
            const el = document.getElementById('bootLoading');
            if (el) el.remove();
        }
        setTimeout(esconderBootLoading, 15000); // trava de segurança: nunca prende a tela

        function applyParsedRows(rows) {
            esconderBootLoading();
            if (typeof zerarAnalisesExcluidas === 'function') zerarAnalisesExcluidas();
            dataset = rows.map(row => {
                if (row.VGV !== undefined && row.VGV !== null && typeof row.VGV === 'string') {
                    let clean = row.VGV.replace(/R\$\s?/, '').replace(/\./g, '').replace(',', '.').trim();
                    row.VGV = parseFloat(clean) || 0;
                } else {
                    row.VGV = getVGV(row);
                }
                return row;
            });
            padronizarNomesCadastro(dataset);

            isMockDataActive = false;
            document.getElementById('sourceBadge').innerHTML = `<span class="h-1.5 w-1.5 rounded-full bg-brand-500 animate-pulse"></span> CONECTADO`;
            document.getElementById('sourceBadge').className = "px-2 py-0.5 rounded-full text-[10px] font-bold bg-brand-500/10 text-brand-500 flex items-center gap-1";
            showToast("Google Sheets ligado e sincronizado com sucesso!");
            document.getElementById('connectionModal').classList.add('hidden');
            processData();
            startAutoRefreshTimer();
        }

        async function tryProxyFetch(url, silent) {
            const fresh = cacheBust(url);
            const proxies = [
                `https://corsproxy.io/?${encodeURIComponent(fresh)}`,
                `https://api.allorigins.win/raw?url=${encodeURIComponent(fresh)}`
            ];
            for (const proxyUrl of proxies) {
                try {
                    const resp = await fetch(proxyUrl, { cache: 'no-store' });
                    if (resp.ok) {
                        const text = await resp.text();
                        if (text.includes('ID') && text.includes('Corretor')) {
                            if (silent) { applyRefreshedCSV(text); }
                            else { processSheetCSV(text); }
                            return;
                        }
                    }
                } catch (e) {
                    console.warn("Proxy falhou:", proxyUrl, e);
                }
            }
            if (silent) { updateSyncStatusUI("counting"); }
            else { showToast("Erro de ligação. Verifique se a planilha está publicada na web.", true); showEmptyState(); }
        }

        function showEmptyState() {
            if (typeof zerarAnalisesExcluidas === 'function') zerarAnalisesExcluidas();
            dataset = [];
            filteredDataset = [];
            isMockDataActive = false;
            document.getElementById('sourceBadge').innerHTML = `<span class="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse"></span> ERRO`;
            document.getElementById('sourceBadge').className = "px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/10 text-rose-400 flex items-center gap-1";
            processData();
        }

        // =========================================================================
        // ✨ NOVO: ENGINE DE AUTO-ATUALIZAÇÃO EM TEMPO REAL (REAL-TIME SYNC) ✨
        // =========================================================================
        // Pausa o auto-refresh enquanto a aba não está visível. Sem isso o BI continuava baixando os
        // 2 CSVs do Google Sheets a cada 15s mesmo esquecido numa aba de fundo — medido em produção:
        // 48 requisições em 5,6 min (~480/hora), ~770ms cada, sem ninguém olhando a tela. Ao voltar
        // pra aba, busca na hora em vez de esperar o próximo tick, então o usuário não perde nada.
        let pausaPorVisibilidadeInstalada = false;
        function instalarPausaPorVisibilidade() {
            if (pausaPorVisibilidadeInstalada) return;
            pausaPorVisibilidadeInstalada = true;
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden') {
                    clearInterval(countdownTimerId);
                    countdownTimerId = null;
                    updateSyncStatusUI("inactive");
                } else {
                    const rateAtual = parseInt(document.getElementById('autoRefreshSelect').value);
                    if (rateAtual > 0 && !isMockDataActive) {
                        silentFetchFromGoogleSheets();
                        silentFetchAgendaFromGoogleSheets();
                    }
                    startAutoRefreshTimer();
                }
            });
        }

        function startAutoRefreshTimer() {
            clearInterval(countdownTimerId);
            instalarPausaPorVisibilidade();

            const rate = parseInt(document.getElementById('autoRefreshSelect').value);
            if (rate === 0 || isMockDataActive) {
                updateSyncStatusUI("inactive");
                return;
            }
            // Aba em segundo plano: não inicia contagem nenhuma (o listener acima religa ao voltar).
            if (document.visibilityState === 'hidden') {
                updateSyncStatusUI("inactive");
                return;
            }

            autoRefreshInterval = rate;
            secondsLeft = autoRefreshInterval;
            updateSyncStatusUI("counting");

            countdownTimerId = setInterval(() => {
                secondsLeft--;
                if (secondsLeft <= 0) {
                    secondsLeft = autoRefreshInterval;
                    silentFetchFromGoogleSheets();
                    silentFetchAgendaFromGoogleSheets();
                }
                updateSyncStatusUI("counting");
            }, 1000);
        }

        // Aplica um CSV recém-baixado (auto-refresh silencioso): só re-renderiza se mudou
        function applyRefreshedCSV(csvText) {
            const results = Papa.parse(csvText, { header: true, skipEmptyLines: true });
            if (!results.data || results.data.length === 0 || results.data[0].ID === undefined || results.data[0].Corretor === undefined) {
                updateSyncStatusUI("counting");
                return;
            }
            esconderBootLoading();
            const novoDataset = results.data.map(row => {
                if (row.VGV !== undefined && row.VGV !== null && typeof row.VGV === 'string') {
                    let cleanVgv = row.VGV.replace(/R\$\s?/, '').replace(/\./g, '').replace(',', '.').trim();
                    row.VGV = parseFloat(cleanVgv) || 0;
                } else {
                    row.VGV = parseFloat(row.VGV) || 0;
                }
                return row;
            });
            padronizarNomesCadastro(novoDataset);

            // Compara com a planilha "pura" (sem Salesforce, com as excluídas de volta; ordem não importa).
            // BUG 29/12/2026: desfazer devolvia as linhas ATUAIS ao estado da planilha e, sem mudança, o
            // painel não era recalculado — a lista do mês voltava a mostrar as análises da planilha.
            // Agora: sem mudança, o Salesforce é reaplicado nas MESMAS linhas (o painel segue certo).
            const assinatura = rows => rows.map(r => JSON.stringify(r)).sort().join('\n');
            const mudou = assinatura(novoDataset) !== assinatura(desfazerAnalisesSalesforce(dataset.concat(analisesExcluidasLinhas)));
            if (mudou) {
                if (typeof zerarAnalisesExcluidas === 'function') zerarAnalisesExcluidas();
                dataset = novoDataset;
            }
            aplicarAnalisesSalesforce(); // análises do Salesforce por cima da planilha (sem mudar a planilha)
            isMockDataActive = false;
            if (mudou) {
                populateDynamicFilters();
                applyFilters();
                showToast("Dados atualizados automaticamente!");
            }
            lastSyncTime = new Date();
            updateSyncStatusUI("counting");
        }

        function silentFetchFromGoogleSheets() {
            if (!googleSheetsUrl || isMockDataActive) return;

            const indicator = document.getElementById('syncIndicator');
            const statusText = document.getElementById('syncStatusText');
            if (indicator && statusText) {
                indicator.className = "h-2 w-2 rounded-full bg-indigo-500 animate-ping";
                statusText.textContent = "A atualizar em segundo plano...";
            }

            // Método 1: download direto com cache-buster
            try {
                Papa.parse(cacheBust(googleSheetsUrl), {
                    download: true,
                    header: true,
                    skipEmptyLines: true,
                    complete: function(results) {
                        if (results.data && results.data.length > 0 && results.data[0].ID !== undefined && results.data[0].Corretor !== undefined) {
                            applyRefreshedCSV(Papa.unparse(results.data));
                        } else {
                            tryProxyFetch(googleSheetsUrl, true); // fallback silencioso
                        }
                    },
                    error: function() {
                        tryProxyFetch(googleSheetsUrl, true); // fallback silencioso
                    }
                });
            } catch (e) {
                tryProxyFetch(googleSheetsUrl, true);
            }
        }

        // ===== AGENDA DE VISITAS: 2ª planilha (ID/Corretor/Cliente/Data/Hora/Empreendimento/
        // Local/Status/Obs), independente da principal — mesmo padrão de fetch/proxy/auto-refresh,
        // só que guarda em agendaDataset/agendaGsheetsUrl em vez de dataset/googleSheetsUrl. =====
        function connectAgendaGoogleSheets() {
            const urlInput = document.getElementById('agendaSheetUrlInput').value.trim();
            if (!urlInput) {
                showToast("Por favor, insira um link de publicação válido.", true);
                return;
            }
            agendaGsheetsUrl = urlInput;
            saveLocalSetting(`${appId}-agenda-gsheets-url`, urlInput);
            pushCloudSettings();
            fetchAgendaFromGoogleSheets(urlInput);
        }

        // Alguns cabeçalhos da Agenda vêm com espaço sobrando (ex.: "Data " em vez de "Data") —
        // sem isso, row['Data'] fica undefined e a linha inteira nunca conta em nenhum período.
        function normalizeAgendaRows(rows) {
            return rows.map(row => {
                const clean = {};
                Object.keys(row).forEach(k => { clean[k.trim()] = row[k]; });
                return clean;
            });
        }

        function applyAgendaParsedRows(rows) {
            agendaPlanilhaRows = normalizeAgendaRows(rows);
            rebuildAgendaDataset();
            showToast("Agenda de Visitas sincronizada com sucesso!");
            applyFilters();
        }

        function fetchAgendaFromGoogleSheets(url) {
            showToast("Sincronizando a Agenda de Visitas...");
            Papa.parse(cacheBust(url), {
                download: true,
                header: true,
                skipEmptyLines: true,
                complete: function(results) {
                    if (results.data && results.data.length > 0 && results.data[0].ID !== undefined && results.data[0].Corretor !== undefined) {
                        applyAgendaParsedRows(results.data);
                    } else {
                        tryAgendaProxyFetch(url);
                    }
                },
                error: function(err) {
                    console.warn("PapaParse direto (agenda) falhou, tentando proxy...", err);
                    tryAgendaProxyFetch(url);
                }
            });
        }

        async function tryAgendaProxyFetch(url, silent) {
            const fresh = cacheBust(url);
            const proxies = [
                `https://corsproxy.io/?${encodeURIComponent(fresh)}`,
                `https://api.allorigins.win/raw?url=${encodeURIComponent(fresh)}`
            ];
            for (const proxyUrl of proxies) {
                try {
                    const resp = await fetch(proxyUrl, { cache: 'no-store' });
                    if (resp.ok) {
                        const text = await resp.text();
                        if (text.includes('ID') && text.includes('Corretor')) {
                            const results = Papa.parse(text, { header: true, skipEmptyLines: true });
                            if (results.data && results.data.length > 0 && results.data[0].ID !== undefined) {
                                if (silent) { applyAgendaRefreshedCSV(results.data); }
                                else { applyAgendaParsedRows(results.data); }
                                return;
                            }
                        }
                    }
                } catch (e) {
                    console.warn("Proxy (agenda) falhou:", proxyUrl, e);
                }
            }
            if (!silent) showToast("Erro ao ligar a Agenda de Visitas. Verifique se está publicada na web.", true);
        }

        // Aplica um CSV recém-baixado da Agenda (auto-refresh silencioso): só re-renderiza se mudou.
        function applyAgendaRefreshedCSV(rows) {
            const normalizado = normalizeAgendaRows(rows);
            const mudou = JSON.stringify(normalizado) !== JSON.stringify(agendaPlanilhaRows);
            agendaPlanilhaRows = normalizado;
            if (mudou) { rebuildAgendaDataset(); applyFilters(); }
        }

        function silentFetchAgendaFromGoogleSheets() {
            if (!agendaGsheetsUrl || isMockDataActive) return;
            try {
                Papa.parse(cacheBust(agendaGsheetsUrl), {
                    download: true,
                    header: true,
                    skipEmptyLines: true,
                    complete: function(results) {
                        if (results.data && results.data.length > 0 && results.data[0].ID !== undefined && results.data[0].Corretor !== undefined) {
                            applyAgendaRefreshedCSV(results.data);
                        } else {
                            tryAgendaProxyFetch(agendaGsheetsUrl, true);
                        }
                    },
                    error: function() { tryAgendaProxyFetch(agendaGsheetsUrl, true); }
                });
            } catch (e) {
                tryAgendaProxyFetch(agendaGsheetsUrl, true);
            }
        }

        // ===== AGENDAMENTOS DO SALESFORCE (Excel "Agendamentos Produtos", 11/11/2026) =====
        // O relatório do Salesforce SOMA à Agenda de Visitas (planilha): nada do que já estava sai.
        // Cada agendamento é guardado pelo código AG-... — anexar de novo só atualiza (ex.: a visita
        // que passou a "realizada"). Vira linha no formato da Agenda: Data = Data Agendamento (dia
        // marcado), Status compareceu quando "Visita Realizada" = verdadeiro (Data da visita = a do
        // relatório), nao_compareceu quando o dia já passou sem visita, agendada quando ainda vai
        // acontecer. Mesmo agendamento já lançado na planilha (mesmo corretor, mesmo dia, mesmo
        // cliente) NÃO entra de novo — só promove a linha da planilha a "compareceu" se o Salesforce
        // registrou a visita. Nuvem: prospeccao/agenda-salesforce (mesma regra da Prospecção:
        // leitura pública, escrita com login), mapa { linhas: { 'AG-...': linha } }.
        let agendaPlanilhaRows = [];
        let agendaSalesforce = {};
        // Decisão do usuário (11/11/2026): os agendamentos do Salesforce valem A PARTIR do mês
        // comercial de Novembro/2026 (início configurado em "Meses Comerciais"; 10/11 se não houver).
        // Antes disso continua só a planilha da Agenda — linhas anteriores do Excel são ignoradas.
        function inicioAgendaSalesforce() {
            const cfg = typeof getMesComercialConfig === 'function' ? getMesComercialConfig('Novembro', 2026) : null;
            return (cfg && cfg.inicio) || '2026-11-10';
        }
        try { const v = JSON.parse(localStorage.getItem(`${appId}-agenda-salesforce`) || '{}'); if (v && typeof v === 'object') agendaSalesforce = v; } catch (e) {}
        let agendaSfUnsub = null;
        const docAgendaSf = () => fbDb.collection('prospeccao').doc('agenda-salesforce');

        // Confere manual da visita (diretor marca "Veio" / "Não veio" no detalhe da Agenda).
        // Fica em prospeccao/agenda-confere = { marcas: { chave: { st, em } } }. Se a planilha ou o
        // Excel do Salesforce já dizem "compareceu", vale a fonte — o confere só decide o resto.
        let agendaConfere = {};
        let agendaConfereUnsub = null;
        try { const v = JSON.parse(localStorage.getItem(`${appId}-agenda-confere`) || '{}'); if (v && typeof v === 'object') agendaConfere = v; } catch (e) {}
        const docAgendaConfere = () => fbDb.collection('prospeccao').doc('agenda-confere');
        function chaveConfereAgenda(r) {
            const id = String(r.ID || '').trim();
            if (/^AG-/i.test(id)) return id;
            if (id) return 'PL-' + id;
            return 'X-' + stripDiacritics([r.Corretor, String(r.Data || '').slice(0, 10), r.Cliente].join('|')).toLowerCase().replace(/[^a-z0-9|-]+/g, '');
        }
        function aplicarConfereAgenda(rows) {
            rows.forEach(r => {
                const chave = chaveConfereAgenda(r);
                Object.defineProperty(r, '_chaveConfere', { value: chave, enumerable: false, configurable: true, writable: true });
                const m = agendaConfere[chave];
                if (!m || !m.st || normalizeAgendaStatus(r.Status) === 'compareceu') return;
                Object.defineProperty(r, '_statusFonte', { value: r.Status, enumerable: false, configurable: true, writable: true });
                Object.defineProperty(r, '_confereManual', { value: m.st, enumerable: false, configurable: true, writable: true });
                r.Status = m.st;
            });
        }
        function marcarConfereAgenda(chave, st) {
            if (!isDiretor) { showToast('Entre como diretor pra conferir a visita.', true); return false; }
            if (st) agendaConfere[chave] = { st, em: new Date().toISOString() }; else delete agendaConfere[chave];
            saveLocalSetting(`${appId}-agenda-confere`, JSON.stringify(agendaConfere));
            if (fbDb) docAgendaConfere().set({ tipo: 'agenda-confere', marcas: { [chave]: st ? agendaConfere[chave] : firebase.firestore.FieldValue.delete() }, _updatedAt: Date.now() }, { merge: true })
                .catch(err => { console.warn('Confere da agenda (nuvem):', err); showToast('Não foi possível salvar o confere na nuvem — ficou neste navegador.', true); });
            rebuildAgendaDataset();
            if (typeof applyFilters === 'function' && appBooted) applyFilters();
            return true;
        }
        function startAgendaConfereSync() {
            if (!fbDb || agendaConfereUnsub) return;
            agendaConfereUnsub = docAgendaConfere().onSnapshot(snap => {
                if (snap.metadata && snap.metadata.fromCache && !snap.exists) return;
                const marcas = (snap.exists && snap.data() && snap.data().marcas) || {};
                if (JSON.stringify(marcas) === JSON.stringify(agendaConfere)) return;
                agendaConfere = marcas;
                saveLocalSetting(`${appId}-agenda-confere`, JSON.stringify(agendaConfere));
                rebuildAgendaDataset();
                if (typeof applyFilters === 'function' && appBooted) applyFilters();
            }, err => { agendaConfereUnsub = null; console.warn('Confere da agenda (nuvem) leitura:', err); });
        }

        const chaveClienteAgenda = n => stripDiacritics(String(n || '')).toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 2);
        const mesmoClienteAgenda = (a, b) => { const x = chaveClienteAgenda(a), y = chaveClienteAgenda(b); return !!x[0] && x[0] === y[0] && (!x[1] || !y[1] || x[1] === y[1]); };
        const isoDeData = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const brDeData = d => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;

        function rebuildAgendaDataset() {
            const inicioSf = inicioAgendaSalesforce();
            // A partir do início de Novembro/2026 a fonte é SÓ o Excel do Salesforce: agendamento da
            // planilha marcado (Data de Cadastro) nesse período sai — se existir, vem pelo Excel.
            const marcadoEm = r => { const d = parseDate(r['Data de Cadastro']) || parseDate(r.Data); return d ? isoDeData(d) : ''; };
            const planilha = (agendaPlanilhaRows || []).filter(r => marcadoEm(r) < inicioSf).map(r => Object.assign({}, r));
            const usadas = new Set();
            const extras = [];
            Object.values(agendaSalesforce || {}).forEach(sf => {
                if (!sf || !sf.ID || String(sf.Data || '') < inicioSf) return;
                const i = planilha.findIndex((r, idx) => !usadas.has(idx) && r.Corretor === sf.Corretor
                    && String(r.Data || '').slice(0, 10) === sf.Data && mesmoClienteAgenda(r.Cliente, sf.Cliente));
                if (i < 0) { extras.push(Object.assign({}, sf)); return; }
                usadas.add(i);
                if (normalizeAgendaStatus(sf.Status) === 'compareceu' && !isCompareceu(planilha[i])) {
                    planilha[i].Status = 'compareceu';
                    if (sf['Data da visita']) planilha[i]['Data da visita'] = sf['Data da visita'];
                    planilha[i]._visitaPeloSalesforce = sf.ID;
                }
            });
            agendaDataset = planilha.concat(extras);
            aplicarConfereAgenda(agendaDataset);
            agendaDataset = dedupAgendaMesmoDia(agendaDataset);
        }
        // Duplicado no mesmo dia (mesmo corretor + mesmo cliente, 2 primeiros nomes) conta 1 só
        // (17/12/2026). Fica a linha com o status mais avançado: compareceu > não compareceu >
        // agendada; empate → a que tem horário, depois a do Salesforce (AG-).
        function dedupAgendaMesmoDia(rows) {
            const peso = r => ({ compareceu: 3, nao_compareceu: 2, agendada: 1 }[normalizeAgendaStatus(r.Status)] || 0) * 4 + (r['Horário'] ? 2 : 0) + (/^AG-/i.test(r.ID || '') ? 1 : 0);
            const grupos = new Map(), fora = new Set();
            rows.forEach(r => {
                const dia = String(r.Data || '').slice(0, 10), nome = chaveClienteAgenda(r.Cliente);
                if (!dia || !nome[0] || !r.Corretor) return;
                const k = `${stripDiacritics(r.Corretor).toLowerCase()}|${dia}|${nome[0]}`;
                const g = grupos.get(k) || []; grupos.set(k, g);
                const igual = g.find(x => mesmoClienteAgenda(x.Cliente, r.Cliente));
                if (!igual) { g.push(r); return; }
                if (peso(r) > peso(igual)) { fora.add(igual); g[g.indexOf(igual)] = r; } else fora.add(r);
            });
            return fora.size ? rows.filter(r => !fora.has(r)) : rows;
        }

        rebuildAgendaDataset(); // agendamentos do Salesforce já guardados aparecem mesmo sem a planilha da Agenda

        function ehExcelAgendamentosSf(matriz) {
            return (matriz || []).some(l => (l || []).some(c => String(c).trim() === 'Código do agendamento'));
        }

        function applyAgendamentosSalesforce(matriz) {
            const iCab = matriz.findIndex(l => (l || []).some(c => String(c).trim() === 'Código do agendamento'));
            if (iCab < 0) { showToast('Não achei a coluna "Código do agendamento" nesse Excel.', true); return false; }
            const cab = matriz[iCab].map(c => stripDiacritics(String(c || '')).toLowerCase().replace(/\s+/g, ' ').trim());
            const idx = nome => cab.indexOf(nome);
            const pega = (l, nome) => { const i = idx(nome); return i < 0 ? '' : l[i]; };
            const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
            const novas = {}, naoReconhecidos = new Set();
            let semData = 0, visitas = 0, antesDoInicio = 0;
            const inicioSf = inicioAgendaSalesforce();
            matriz.slice(iCab + 1).forEach(l => {
                const id = String(pega(l, 'codigo do agendamento') || '').trim();
                if (!/^AG-/i.test(id)) return; // total, contagem, rodapé
                const d = dataLeadCrm(pega(l, 'data agendamento'));
                if (!d) { semData++; return; }
                if (isoDeData(d) < inicioSf) { antesDoInicio++; return; }
                const bruto = String(pega(l, 'corretor: nome completo') || '').trim();
                const map = mapearCorretorCrm(bruto);
                if (bruto && !map.reconhecido) naoReconhecidos.add(map.nome);
                // Dia em que o agendamento foi FEITO (19/12/2026): coluna "Data de criação" do relatório,
                // se existir; senão, o dia em que o AG- apareceu pela 1ª vez na importação (o robô
                // importa a cada 5 min). Sem nenhum dos dois, fica como antes (data da visita).
                const anterior = agendaSalesforce[id.toUpperCase()];
                const criado = dataLeadCrm(pega(l, 'data de criacao')) || dataLeadCrm(pega(l, 'criado em')) || dataLeadCrm(pega(l, 'data de criacao do agendamento'));
                let agendadoEm = criado ? isoDeData(criado) : ((anterior && anterior['Agendado em']) || '');
                if (!agendadoEm && !anterior && Object.keys(agendaSalesforce).length && isoDeData(d) >= isoDeData(hoje)) agendadoEm = isoDeData(new Date());
                const realizada = /^(true|verdadeiro|sim|1)$/i.test(String(pega(l, 'visita realizada')).trim());
                const dv = realizada ? (dataLeadCrm(pega(l, 'data da visita')) || d) : null;
                if (realizada) visitas++;
                novas[id.toUpperCase()] = {
                    'ID': id.toUpperCase(),
                    'Corretor': map.nome,
                    'Cliente': String(pega(l, 'conta: nome da conta') || '').trim(),
                    'Data de Cadastro': agendadoEm ? agendadoEm.split('-').reverse().join('/') : brDeData(d),
                    'Agendado em': agendadoEm,
                    'Data': isoDeData(d),
                    'Horário': '',
                    'Empreendimento': String(pega(l, 'nome do empreendimento') || '').trim(),
                    'Local': String(pega(l, 'pdv: nome do empreendimento') || '').trim(),
                    'Situação': '',
                    'Status': realizada ? 'compareceu' : (d < hoje ? 'nao_compareceu' : 'agendada'),
                    'Data da visita': dv ? brDeData(dv) : '',
                    'Observações': '',
                    'Origem': 'Salesforce',
                    'Origem da conta': String(pega(l, 'conta: origem da conta') || '').trim(),
                    'Canal': String(pega(l, 'canal de vendas') || '').trim(),
                    'Ranking': String(pega(l, 'conta: ranking') || '').trim()
                };
            });
            const ids = Object.keys(novas);
            const brInicio = inicioSf.split('-').reverse().join('/');
            if (!ids.length) {
                showToast(antesDoInicio ? `Nenhum agendamento a partir de ${brInicio} (início de Novembro) — os ${antesDoInicio} desse Excel são anteriores e continuam pela planilha da Agenda.` : 'Nenhum agendamento (AG-...) com data nesse Excel.', true);
                return false;
            }
            const jaTinha = ids.filter(id => agendaSalesforce[id]).length;
            Object.assign(agendaSalesforce, novas);
            saveLocalSetting(`${appId}-agenda-salesforce`, JSON.stringify(agendaSalesforce));
            rebuildAgendaDataset();
            const naPlanilha = ids.filter(id => !agendaDataset.some(r => r.ID === id)).length;
            const promovidas = agendaDataset.filter(r => r._visitaPeloSalesforce && novas[r._visitaPeloSalesforce]).length;
            applyFilters();
            const salvou = enviarAgendaSfNuvem(novas);
            const esc = t => String(t).replace(/[&<>"']/g, ch => '&#' + ch.charCodeAt(0) + ';');
            const html = `<p><b class="text-slate-200">Agendamentos (Salesforce):</b> <b class="text-emerald-300">${ids.length - jaTinha}</b> novos`
                + (jaTinha ? ` · <b class="text-sky-300">${jaTinha}</b> já existiam (atualizados)` : '')
                + ` · <b class="text-cyan-300">${visitas}</b> com visita realizada`
                + (naPlanilha ? ` · <b class="text-violet-300">${naPlanilha}</b> já estavam na Agenda (não contados de novo${promovidas ? `; ${promovidas} ${promovidas === 1 ? 'passou' : 'passaram'} a "compareceu" pelo Salesforce` : ''})` : '')
                + (semData ? ` · <b class="text-rose-300">${semData}</b> sem data (ignorados)` : '')
                + (antesDoInicio ? ` · <b class="text-slate-300">${antesDoInicio}</b> antes de ${brInicio} (ignorados: até lá vale a planilha da Agenda)` : '') + '</p>'
                + (naoReconhecidos.size
                    ? `<p class="mt-1 text-amber-300"><i class="fa-solid fa-triangle-exclamation"></i> Corretores não encontrados no BI (entraram como estão): ${[...naoReconhecidos].map(esc).join(', ')}</p>`
                    : '<p class="mt-1 text-emerald-400"><i class="fa-solid fa-check"></i> Todos os corretores foram reconhecidos.</p>')
                + (salvou ? '' : '<p class="mt-1 text-amber-300"><i class="fa-solid fa-lock"></i> Sem login de diretor: ficou só neste navegador. Entre como diretor e anexe de novo pra valer em todos os aparelhos.</p>');
            ['agendaSfResumo', 'prospeccaoImportResumo'].forEach(id => { const el = document.getElementById(id); if (el) { el.innerHTML = html; el.classList.remove('hidden'); } });
            renderAgendaSfInfo();
            showToast(`Agendamentos do Salesforce: ${ids.length} lidos (${visitas} com visita).`);
            return true;
        }

        function enviarAgendaSfNuvem(parcial) {
            if (!fbDb || !isDiretor) return false;
            docAgendaSf().set({ tipo: 'agenda-salesforce', linhas: parcial, _updatedAt: Date.now() }, { merge: true })
                .catch(err => { console.warn('Agenda Salesforce (nuvem):', err); showToast('Não foi possível salvar os agendamentos na nuvem — ficaram neste navegador.', true); });
            return true;
        }

        function startAgendaSfSync() {
            if (!fbDb || agendaSfUnsub) return;
            agendaSfUnsub = docAgendaSf().onSnapshot(snap => {
                if (snap.metadata && snap.metadata.fromCache && !snap.exists) return;
                const linhas = (snap.exists && snap.data() && snap.data().linhas) || {};
                // Nuvem prevalece; o que só existe aqui (anexado sem login) continua.
                const juntas = Object.assign({}, agendaSalesforce, linhas);
                if (JSON.stringify(juntas) === JSON.stringify(agendaSalesforce)) return;
                agendaSalesforce = juntas;
                saveLocalSetting(`${appId}-agenda-salesforce`, JSON.stringify(agendaSalesforce));
                rebuildAgendaDataset();
                renderAgendaSfInfo();
                if (typeof applyFilters === 'function' && appBooted) applyFilters();
                if (appBooted && typeof integAvisarDadosNovos === 'function') integAvisarDadosNovos('agendamentos');
            }, err => { agendaSfUnsub = null; console.warn('Agenda Salesforce (nuvem) leitura:', err); });
        }

        function apagarAgendaSalesforce() {
            const n = Object.keys(agendaSalesforce).length;
            if (!n || !confirm(`Apagar os ${n} agendamentos importados do Salesforce? A Agenda de Visitas (planilha) não é afetada.`)) return;
            agendaSalesforce = {};
            saveLocalSetting(`${appId}-agenda-salesforce`, '{}');
            if (fbDb && isDiretor) docAgendaSf().set({ tipo: 'agenda-salesforce', linhas: {}, _updatedAt: Date.now() })
                .catch(err => console.warn('Agenda Salesforce (apagar):', err));
            rebuildAgendaDataset();
            renderAgendaSfInfo();
            applyFilters();
            showToast('Agendamentos do Salesforce removidos.');
        }

        function toggleAgendaSfModal() {
            const m = document.getElementById('agendaSfModal');
            if (!m) return;
            m.classList.toggle('hidden');
            if (!m.classList.contains('hidden')) renderAgendaSfInfo();
        }

        // Resumo por corretor do que está importado (por mês comercial da data): Agendamentos pela
        // Data Agendamento, Visitas pela Data da visita — aparece logo depois de anexar.
        function renderAgendaSfTabela() {
            const el = document.getElementById('agendaSfTabela');
            if (!el) return;
            const linhas = Object.values(agendaSalesforce).filter(r => r && String(r.Data || '') >= inicioAgendaSalesforce());
            if (!linhas.length) { el.innerHTML = ''; return; }
            const mesDe = v => { const d = parseDate(v); if (!d) return ''; const m = mesComercialDaDataProspeccao(d); return m; };
            const nomeMes = k => { const [a, m] = k.split('/'); return `${getMesName(+m)}/${a}`; };
            const porMes = {};
            linhas.forEach(r => {
                const mA = mesDe(r['Data de Cadastro']);
                if (mA) { const t = ((porMes[mA] = porMes[mA] || {})[r.Corretor || 'Sem corretor'] = (porMes[mA] || {})[r.Corretor || 'Sem corretor'] || { ag: 0, vi: 0 }); t.ag++; }
                if (normalizeAgendaStatus(r.Status) === 'compareceu') {
                    const mV = mesDe(r['Data da visita'] || r['Data de Cadastro']);
                    if (mV) { const t = ((porMes[mV] = porMes[mV] || {})[r.Corretor || 'Sem corretor'] = (porMes[mV] || {})[r.Corretor || 'Sem corretor'] || { ag: 0, vi: 0 }); t.vi++; }
                }
            });
            const esc = t => String(t).replace(/[&<>"']/g, ch => '&#' + ch.charCodeAt(0) + ';');
            el.innerHTML = Object.keys(porMes).sort().reverse().map(mes => {
                const corr = porMes[mes];
                const nomes = Object.keys(corr).sort((a, b) => corr[b].ag - corr[a].ag || a.localeCompare(b, 'pt-BR'));
                const tot = nomes.reduce((t, n) => ({ ag: t.ag + corr[n].ag, vi: t.vi + corr[n].vi }), { ag: 0, vi: 0 });
                return `<div class="mb-3 rounded-lg border border-slate-800 overflow-hidden">
                    <div class="px-3 py-1.5 bg-slate-950 text-[11px] font-bold text-slate-300 flex justify-between"><span>${esc(nomeMes(mes))}</span><span class="text-slate-500">importados do Salesforce</span></div>
                    <table class="w-full text-[11px]"><thead><tr class="text-[10px] uppercase tracking-wider text-slate-500"><th class="text-left px-3 py-1">Corretor</th><th class="px-2 py-1 text-center">Agendamentos</th><th class="px-2 py-1 text-center">Visitas</th></tr></thead>
                    <tbody>${nomes.map(n => `<tr class="border-t border-slate-800/60"><td class="px-3 py-1 text-slate-200">${esc(n)}</td><td class="px-2 py-1 text-center font-bold text-violet-300">${corr[n].ag}</td><td class="px-2 py-1 text-center font-bold text-cyan-300">${corr[n].vi}</td></tr>`).join('')}
                    <tr class="border-t border-slate-700 bg-slate-950/60 font-black"><td class="px-3 py-1 text-slate-300">Total</td><td class="px-2 py-1 text-center text-violet-200">${tot.ag}</td><td class="px-2 py-1 text-center text-cyan-200">${tot.vi}</td></tr></tbody></table></div>`;
            }).join('');
        }

        function renderAgendaSfInfo() {
            renderAgendaSfTabela();
            const el = document.getElementById('agendaSfInfo');
            if (!el) return;
            const linhas = Object.values(agendaSalesforce).filter(r => r && String(r.Data || '') >= inicioAgendaSalesforce());
            if (!linhas.length) { el.innerHTML = '<span class="text-slate-500">Nenhum agendamento do Salesforce importado ainda.</span>'; return; }
            const vis = linhas.filter(r => normalizeAgendaStatus(r.Status) === 'compareceu').length;
            const datas = linhas.map(r => r.Data).filter(Boolean).sort();
            const br = iso => iso ? iso.split('-').reverse().join('/') : '';
            el.innerHTML = `<span class="text-slate-300"><b>${linhas.length}</b> agendamentos importados · <b>${vis}</b> com visita · ${br(datas[0])} a ${br(datas[datas.length - 1])}</span>
                <button onclick="apagarAgendaSalesforce()" class="ml-2 text-[10px] font-bold text-rose-300 hover:text-rose-200"><i class="fa-solid fa-trash-can mr-1"></i>Apagar importados</button>`;
        }

        function handleAgendaSfFileInput(evt) {
            const file = evt.target.files && evt.target.files[0];
            if (!file) return;
            evt.target.value = '';
            lerExcelMatriz(file).then(m => { if (m) applyAgendamentosSalesforce(m); });
        }

        function lerExcelMatriz(file) {
            return carregarSheetJs().then(() => new Promise(resolve => {
                const reader = new FileReader();
                reader.onload = e => {
                    try {
                        const wb = XLSX.read(new Uint8Array(e.target.result), { type: 'array', cellDates: true });
                        resolve(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: true }));
                    } catch (err) { console.warn('Falha ao ler Excel:', err); showToast('Não foi possível ler esse Excel.', true); resolve(null); }
                };
                reader.onerror = () => { showToast('Não foi possível ler esse arquivo.', true); resolve(null); };
                reader.readAsArrayBuffer(file);
            })).catch(() => { showToast('Não deu pra carregar o leitor de Excel (sem internet?).', true); return null; });
        }

        // ====== ANÁLISES DO SALESFORCE (29/12/2026) ======
        // Relatório "ACOMPANHAMENTO DE PROCESSO" (Avaliações de crédito full), puxado pelo robô a cada
        // 5 min. COMPLEMENTA a planilha principal (não substitui), a partir do mês comercial de
        // Dezembro/2026 (decisão do diretor em 29/12/2026):
        //   • cliente que já está na planilha → não conta de novo; se o Salesforce diz "Análise
        //     aprovada" e a planilha ainda não diz Aprovado, a linha passa a Aprovado (data de aprovação
        //     = dia em que o robô viu a aprovação; na 1ª importação, a data de criação);
        //   • cliente que NÃO está na planilha → entra como análise nova (ID SF-<FID>), Construtora
        //     DIRECIONAL, e conta como aprovação quando estiver aprovada.
        // A planilha nunca é alterada e nada dela é rebaixado (Aprovado na planilha continua Aprovado).
        // Nuvem: prospeccao/analises-salesforce = { linhas: { FID: linha } } — SEM CPF, telefone,
        // e-mail, renda ou justificativa (o doc é de leitura pública como o resto de prospeccao/).
        let analisesSalesforce = {};
        try { const v = JSON.parse(localStorage.getItem(`${appId}-analises-salesforce`) || '{}'); if (v && typeof v === 'object') analisesSalesforce = v; } catch (e) {}
        let analisesSfUnsub = null;
        const docAnalisesSf = () => fbDb.collection('prospeccao').doc('analises-salesforce');
        function inicioAnalisesSalesforce() {
            const cfg = typeof getMesComercialConfig === 'function' ? getMesComercialConfig('Dezembro', 2026) : null;
            return (cfg && cfg.inicio) || '2026-12-08';
        }
        const chaveClienteAnalise = n => stripDiacritics(String(n || '')).toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();
        const ehAnaliseSfAprovada = st => /aprovad/i.test(stripDiacritics(String(st || '')));
        const ehAnaliseSfReprovada = st => /reprovad/i.test(stripDiacritics(String(st || '')));

        // REPROVADO x PENDENTE (29/12/2026): o Salesforce marca "Análise reprovada" para quase tudo que
        // não foi aprovado — inclusive SICAQ aprovado com pendência de documento. Quem diz o que é de
        // verdade é a JUSTIFICATIVA do correspondente. Lemos o texto e guardamos só a CATEGORIA no
        // registro público ('Sit'); o texto continua só no privado/analises-obs.
        //   Reprovado  → "SICAQ reprovado", "reprovado pelo seguinte motivo", "não abre margem",
        //                "fora da política", BPC/LOAS, ou reprovada sem justificativa.
        //   BACEN      → dívidas no SCR / prejuízo / registrato (condicionado por BACEN).
        //   Restrição  → restrição externa, Serasa, SPC, Refin/Pefin, protesto.
        //   Pendente   → o resto: documentos, extratos, CTPS, certidão, carta de cancelamento,
        //                validação de renda, aguardando agência etc.
        function classificarJustificativaSf(txt) {
            const t = stripDiacritics(String(txt || '')).toLowerCase().replace(/\s+/g, ' ').trim();
            if (!t) return 'Reprovado';
            if (/sicaq\s+(segue\s+|permanece\s+)?reprovad|reprovad[oa]\s+pelo|credito\s+reprovad|nao abr(e|indo) margem|fora da polic|\bbpc\b|\bloas\b/.test(t)) return 'Reprovado';
            if (/\bscr\b|prejuizo|registrato|bacen/.test(t)) return 'BACEN';
            if (/restri[cç]|serasa|\bspc\b|refin|pefin|protesto/.test(t)) return 'Restrição';
            return 'Pendente';
        }
        // Situação de um FID do Salesforce no BI.
        function situacaoAnaliseSf(a) {
            if (ehAnaliseSfAprovada(a.Status)) return 'Aprovado';
            if (!ehAnaliseSfReprovada(a.Status)) return 'Em Análise';
            if (a.Sit) return a.Sit;
            if (analisesObsCarregadas) return classificarJustificativaSf(analisesObs[a.FID]);
            return 'Reprovado';
        }
        let analisesObsCarregadas = false;
        // Diretor logado: preenche/corrige a categoria dos FIDs já importados (antes desta regra) a
        // partir das justificativas, e manda pra nuvem — assim o gerente pelo link vê o mesmo.
        function completarSituacaoAnalisesSf() {
            if (!analisesObsCarregadas) return;
            const mudou = {};
            Object.values(analisesSalesforce || {}).forEach(a => {
                if (!a || !a.FID || !ehAnaliseSfReprovada(a.Status)) return;
                const sit = classificarJustificativaSf(analisesObs[a.FID]);
                if (a.Sit !== sit) { a.Sit = sit; mudou[a.FID] = a; }
            });
            if (!Object.keys(mudou).length) return;
            saveLocalSetting(`${appId}-analises-salesforce`, JSON.stringify(analisesSalesforce));
            if (isDiretor) enviarAnalisesSfNuvem(mudou);
            if (typeof applyFilters === 'function' && appBooted) applyFilters();
        }

        function ehExcelAnalisesSf(matriz) {
            const cab = (matriz || []).find(l => (l || []).some(c => stripDiacritics(String(c || '')).toLowerCase().trim() === 'status analise banco'));
            return !!cab && cab.some(c => String(c || '').trim() === 'FID');
        }

        function applyAnalisesSalesforce(matriz) {
            const chave = c => stripDiacritics(String(c || '')).toLowerCase().replace(/\s+/g, ' ').trim();
            const iCab = matriz.findIndex(l => (l || []).some(c => chave(c) === 'status analise banco'));
            if (iCab < 0) { showToast('Não achei a coluna "Status Análise Banco" nesse Excel.', true); return false; }
            const cab = matriz[iCab].map(chave);
            const pega = (l, nome) => { const i = cab.indexOf(nome); return i < 0 ? '' : l[i]; };
            const inicio = inicioAnalisesSalesforce();
            const hojeIso = isoDeData(new Date());
            const primeiraVez = !Object.keys(analisesSalesforce).length;
            const novas = {}, naoReconhecidos = new Set(), obsNovas = {};
            let antesDoInicio = 0, semData = 0;
            matriz.slice(iCab + 1).forEach(l => {
                const fidBruto = pega(l, 'fid');
                const fid = String(typeof fidBruto === 'number' ? Math.round(fidBruto) : fidBruto || '').replace(/\D/g, '');
                if (!fid) return; // total / rodapé
                const criado = dataLeadCrm(pega(l, 'data de criacao'));
                if (!criado) { semData++; return; }
                if (isoDeData(criado) < inicio) { antesDoInicio++; return; }
                const bruto = String(pega(l, 'corretor') || '').trim();
                const map = mapearCorretorCrm(bruto);
                if (bruto && !map.reconhecido) naoReconhecidos.add(map.nome);
                const status = String(pega(l, 'status analise banco') || '').trim();
                const anterior = analisesSalesforce[fid];
                let aprovadoEm = '';
                if (ehAnaliseSfAprovada(status)) {
                    const col = dataLeadCrm(pega(l, 'data de aprovacao')) || dataLeadCrm(pega(l, 'data da aprovacao'));
                    aprovadoEm = col ? isoDeData(col)
                        : (anterior && anterior['Aprovado em']) || (primeiraVez ? isoDeData(criado) : hojeIso);
                }
                const op = /OP-\d+/i.exec(String(pega(l, 'oportunidade') || ''));
                const valor = parseFloat(pega(l, 'valor estimado compra e venda')) || 0;
                const just = String(pega(l, 'justificativa') || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 5000);
                if (just && just !== analisesObs[fid]) obsNovas[fid] = just;
                novas[fid] = {
                    'FID': fid,
                    'Oportunidade': op ? op[0].toUpperCase() : '',
                    'Corretor': map.nome,
                    'Cliente': String(pega(l, 'conta') || '').trim(),
                    'Status': status,
                    'Criado em': isoDeData(criado),
                    'Aprovado em': aprovadoEm,
                    'Empreendimento': String(pega(l, 'empreendimento') || '').trim(),
                    'Correspondente': String(pega(l, 'correspondente') || '').replace(/\s+/g, ' ').trim(),
                    'Ranking': String(pega(l, 'oportunidade: ranking') || '').replace(/[^\p{L}\s]/gu, '').trim(),
                    'Valor estimado': valor
                };
                if (ehAnaliseSfReprovada(status)) novas[fid].Sit = classificarJustificativaSf(just);
                // MUDOU NO SALESFORCE (29/12/2026): status, categoria ou justificativa diferente do que
                // já tínhamos → carimba mudouTs. Status marcado à mão no BI ANTES disso deixa de valer
                // (volta ao automático), pra o BI seguir o que aconteceu depois no Salesforce.
                if (anterior) {
                    const mudou = String(anterior.Status || '') !== status
                        || (anterior.Sit && novas[fid].Sit && anterior.Sit !== novas[fid].Sit)
                        || (analisesObsCarregadas && just !== String(analisesObs[fid] || ''));
                    if (mudou) novas[fid].mudouTs = Date.now();
                    else if (anterior.mudouTs) novas[fid].mudouTs = anterior.mudouTs;
                }
            });
            const ids = Object.keys(novas);
            if (!ids.length) {
                showToast(antesDoInicio ? `Nenhuma análise a partir de ${inicio.split('-').reverse().join('/')} (início de Dezembro) nesse Excel.` : 'Nenhuma análise (FID) nesse Excel.', true);
                return false;
            }
            Object.assign(analisesSalesforce, novas);
            saveLocalSetting(`${appId}-analises-salesforce`, JSON.stringify(analisesSalesforce));
            enviarAnalisesSfNuvem(novas);
            // Observação do banco vai pro privado/ (só diretor lê) — não pro doc público.
            if (Object.keys(obsNovas).length) {
                Object.assign(analisesObs, obsNovas);
                if (fbDb && isDiretor) docAnalisesObs().set({ obs: obsNovas, _updatedAt: Date.now() }, { merge: true }).catch(err => console.warn('Observações das análises (nuvem):', err));
            }
            if (typeof applyFilters === 'function' && appBooted) applyFilters();
            const apr = ids.filter(id => ehAnaliseSfAprovada(novas[id].Status)).length;
            showToast(`Análises do Salesforce: ${ids.length} lidas (${apr} aprovadas)${naoReconhecidos.size ? ` · corretores não reconhecidos: ${[...naoReconhecidos].join(', ')}` : ''}.`);
            return true;
        }

        function enviarAnalisesSfNuvem(parcial) {
            if (!fbDb || !isDiretor) return false;
            docAnalisesSf().set({ tipo: 'analises-salesforce', linhas: parcial, _updatedAt: Date.now() }, { merge: true })
                .catch(err => { console.warn('Análises Salesforce (nuvem):', err); showToast('Não foi possível salvar as análises na nuvem — ficaram neste navegador.', true); });
            return true;
        }

        function startAnalisesSfSync() {
            if (!fbDb || analisesSfUnsub) return;
            analisesSfUnsub = docAnalisesSf().onSnapshot(snap => {
                if (snap.metadata && snap.metadata.fromCache && !snap.exists) return;
                const linhas = (snap.exists && snap.data() && snap.data().linhas) || {};
                const juntas = Object.assign({}, analisesSalesforce, linhas);
                if (JSON.stringify(juntas) === JSON.stringify(analisesSalesforce)) return;
                analisesSalesforce = juntas;
                saveLocalSetting(`${appId}-analises-salesforce`, JSON.stringify(analisesSalesforce));
                if (typeof applyFilters === 'function' && appBooted) applyFilters();
                if (appBooted && typeof integAvisarDadosNovos === 'function') integAvisarDadosNovos('análises');
            }, err => { analisesSfUnsub = null; console.warn('Análises Salesforce (nuvem) leitura:', err); });
        }

        // Tira do dataset o que veio do Salesforce (linhas novas e aprovações sobrepostas), deixando
        // exatamente o que a planilha disse. Usado antes de reaplicar e pra comparar com a planilha.
        // SÓ SALESFORCE (29/12/2026, pedido do gestor): a partir do início do Salesforce (Dezembro/2026),
        // a ANÁLISE vem só dele. Linha da planilha desse período que bate com o Salesforce recebe a data,
        // o mês e a situação do Salesforce; a que não bate perde os campos de análise (continua valendo
        // pra VENDA, se tiver). Antes do Salesforce, a planilha segue como era (histórico).
        const ANALISE_SF_CAMPOS = ['Situação - Analise', 'Data Aprovação', 'Mês Aprovação', 'Data Cadastro', 'Mês Cadastro'];
        function guardarOrigAnaliseSf(r) {
            if (r._analiseSfOrig) return;
            const orig = {}; ANALISE_SF_CAMPOS.forEach(c => { orig[c] = r[c]; });
            // alinharMesesComerciaisPorData guarda o mês original da planilha e volta pra ele quando a
            // data fica vazia — guardamos/zeramos junto, senão a linha "sem análise" voltaria a contar.
            orig.__mp = r._mesPlanilha ? { c: r._mesPlanilha['Mês Cadastro'], a: r._mesPlanilha['Mês Aprovação'] } : null;
            Object.defineProperty(r, '_analiseSfOrig', { value: orig, enumerable: false, configurable: true, writable: true });
        }
        function desfazerAnalisesSalesforce(rows) {
            const fica = [];
            (rows || []).forEach(r => {
                if (!r || r._analiseSfNova) return;
                if (r._analiseSfOrig) {
                    const o = r._analiseSfOrig;
                    ANALISE_SF_CAMPOS.forEach(k => { if (o[k] === undefined) delete r[k]; else r[k] = o[k]; });
                    if (r._mesPlanilha) {
                        if (o.__mp) { r._mesPlanilha['Mês Cadastro'] = o.__mp.c; r._mesPlanilha['Mês Aprovação'] = o.__mp.a; }
                        else { delete r._mesPlanilha['Mês Aprovação']; delete r._mesPlanilha['Mês Cadastro']; }
                    }
                    delete r._analiseSfOrig;
                }
                delete r._analiseSf; delete r._semAnaliseSf;
                fica.push(r);
            });
            return fica;
        }

        function aplicarAnalisesSalesforce() {
            if (!Array.isArray(dataset) || isMockDataActive) return;
            // Linhas excluídas pelo diretor voltam pra base antes de recalcular (podem ter sido restauradas).
            const base = desfazerAnalisesSalesforce(dataset.concat(analisesExcluidasLinhas));
            analisesExcluidasLinhas = [];
            const inicio = inicioAnalisesSalesforce();
            // 1 ANÁLISE POR FID (29/12/2026, pedido do gestor): FID novo = análise nova, mesmo que seja
            // o mesmo cliente com outro correspondente/banco. Cada FID vira uma linha 'SF-<FID>'.
            const sf = Object.values(analisesSalesforce || {}).filter(r => r && r.FID && String(r['Criado em'] || '') >= inicio);
            if (!sf.length) { dataset = base; aplicarAnalisesManuais(dataset); separarAnalisesExcluidas(); return; }
            // Planilha do período por nome do cliente (nome inteiro; senão os 2 primeiros nomes, se for
            // único) — só pra herdar corretor/equipe e o que o diretor já marcou na linha da planilha.
            const porNome = {}, por2 = {};
            const noPeriodoSf = r => { const d = parseDate(r['Data Cadastro']); return !!d && isoLocal(d) >= inicio; };
            const basePeriodo = base.filter(noPeriodoSf);
            basePeriodo.forEach(r => {
                const k = chaveClienteAnalise(r.Cliente);
                if (!k) return;
                (porNome[k] = porNome[k] || []).push(r);
                const k2 = k.split(' ').slice(0, 2).join(' ');
                (por2[k2] = por2[k2] || []).push(r);
            });
            const maisRecente = lista => lista.slice().sort((a, b) => ((parseDate(b['Data Cadastro']) || 0) - (parseDate(a['Data Cadastro']) || 0)))[0];
            const equipeDe = {};
            base.forEach(r => { if (r.Corretor && r.Equipe) { const d = parseDate(r['Data Cadastro']) || 0; if (!equipeDe[r.Corretor] || d >= equipeDe[r.Corretor].d) equipeDe[r.Corretor] = { d, e: r.Equipe }; } });
            const br = iso => iso ? iso.split('-').reverse().join('/') : '';
            const mesDe = iso => { const d = parseDate(iso); if (!d) return ''; const m = mesComercialDaData(d); return `${getMesName(m.idx + 1).toLowerCase()}/${m.ano}`; };
            // Status/observação marcados antes na linha da planilha (PL-<ID>) passam pro FID mais recente do cliente.
            const fidMaisRecente = {};
            sf.forEach(a => { const k = chaveClienteAnalise(a.Cliente); if (k && (!fidMaisRecente[k] || String(a['Criado em']) > String(fidMaisRecente[k]['Criado em']))) fidMaisRecente[k] = a; });
            const novas = [];
            sf.forEach(a => {
                const k = chaveClienteAnalise(a.Cliente);
                const k2 = k.split(' ').slice(0, 2).join(' ');
                const naPlanilha = k ? (porNome[k] || (por2[k2] && por2[k2].length === 1 && k2.includes(' ') ? por2[k2] : null)) : null;
                const pl = naPlanilha ? maisRecente(naPlanilha) : null;
                const aprovada = ehAnaliseSfAprovada(a.Status);
                const corretor = (pl && pl.Corretor) || a.Corretor;
                const row = {
                    'ID': 'SF-' + a.FID,
                    'Data Cadastro': br(a['Criado em']),
                    'Mês Cadastro': mesDe(a['Criado em']),
                    'Corretor': corretor,
                    'Equipe': (pl && pl.Equipe) || (equipeDe[corretor] && equipeDe[corretor].e) || '',
                    'Cliente': a.Cliente,
                    'Construtora': 'DIRECIONAL',
                    'Empreendimento': String(a.Empreendimento || (pl && pl.Empreendimento) || '').toLocaleUpperCase('pt-BR'),
                    'Data Aprovação': aprovada ? br(a['Aprovado em'] || a['Criado em']) : '',
                    'Mês Aprovação': aprovada ? mesDe(a['Aprovado em'] || a['Criado em']) : '',
                    'Situação - Analise': situacaoAnaliseSf(a),
                    'Data Ganho': '', 'Mês Ganho': '', 'Ganho': '', 'Situação - Ganho': '',
                    'VGV': 0,
                    'Origem': 'Salesforce'
                };
                Object.defineProperty(row, '_analiseSfNova', { value: true, enumerable: false, configurable: true, writable: true });
                Object.defineProperty(row, '_analiseSf', { value: a, enumerable: false, configurable: true, writable: true });
                if (pl && pl.ID && fidMaisRecente[k] === a) Object.defineProperty(row, '_chaveHerdada', { value: 'PL-' + String(pl.ID).trim(), enumerable: false, configurable: true, writable: true });
                novas.push(row);
            });
            // Toda linha da planilha do período do Salesforce deixa de ser análise (segue valendo pra venda).
            basePeriodo.forEach(r => {
                guardarOrigAnaliseSf(r);
                ANALISE_SF_CAMPOS.forEach(c => { r[c] = ''; });
                if (r._mesPlanilha) { r._mesPlanilha['Mês Cadastro'] = ''; r._mesPlanilha['Mês Aprovação'] = ''; }
                Object.defineProperty(r, '_semAnaliseSf', { value: true, enumerable: false, configurable: true, writable: true });
            });
            if (novas.length) { aplicarNomesEquipesOrganograma(novas); alinharMesesComerciaisPorData(novas); }
            dataset = base.concat(novas);
            aplicarAnalisesManuais(dataset);
            separarAnalisesExcluidas();
        }

        // ---- Status da análise alterado pelo diretor no BI (29/12/2026) ----
        // Ex.: cliente Pendente → "Aprovado" ou "Aprovado Pendente" (os dois contam como aprovação,
        // porque começam com "Aprovado"). Vale por cima da planilha e do Salesforce, sem mudar nenhum
        // dos dois; "Automático" desfaz. Chave: PL-<ID da planilha> ou SF-<FID> (cliente só no
        // Salesforce). Data da aprovação = dia em que o diretor marcou (se a linha não tinha).
        // Nuvem: prospeccao/analises-manual { marcas: { chave: { st, em } } } — leitura pública (o
        // gerente pelo link vê os mesmos números), escrita só com login de diretor.
        // Observação do banco (Justificativa do Salesforce): privado/analises-obs { obs: { FID: texto } }.
        const STATUS_ANALISE_MANUAL = ['Aprovado', 'Aprovado Pendente', 'Em Análise', 'Pendente', 'BACEN', 'Restrição', 'Tratativa', 'Reprovado'];
        let analisesManual = {}, analisesObs = {};
        try { const v = JSON.parse(localStorage.getItem(`${appId}-analises-manual`) || '{}'); if (v && typeof v === 'object') analisesManual = v; } catch (e) {}
        let analisesManualUnsub = null, analisesObsUnsub = null;
        const docAnalisesManual = () => fbDb.collection('prospeccao').doc('analises-manual');
        const docAnalisesObs = () => fbDb.collection('privado').doc('analises-obs');
        function chaveAnalise(r) {
            if (r._analiseSfNova && r._analiseSf) return 'SF-' + r._analiseSf.FID;
            return r.ID ? 'PL-' + String(r.ID).trim() : '';
        }
        function aplicarAnalisesManuais(rows) {
            const br = iso => iso ? iso.split('-').reverse().join('/') : '';
            const mesDe = iso => { const d = parseDate(iso); if (!d) return ''; const m = mesComercialDaData(d); return `${getMesName(m.idx + 1).toLowerCase()}/${m.ano}`; };
            (rows || []).forEach(r => {
                if (!r) return;
                const chave = chaveAnalise(r);
                if (!chave) return;
                Object.defineProperty(r, '_chaveAnalise', { value: chave, enumerable: false, configurable: true, writable: true });
                // Linha da planilha que já foi "só Salesforce" antes: herda o que foi marcado nela.
                const m = analisesManual[chave] || (r._chaveHerdada && analisesManual[r._chaveHerdada]);
                if (r._analiseManual) delete r._analiseManual;
                if (r._manualDescartado) delete r._manualDescartado;
                if (!m || !m.st || r._semAnaliseSf) return;
                // Salesforce mudou depois da marcação manual → a marcação não vale mais.
                const tsMarca = m.emTs || (m.em ? Date.parse(m.em + 'T23:59:59') : 0);
                if (r._analiseSf && r._analiseSf.mudouTs && r._analiseSf.mudouTs > tsMarca) {
                    Object.defineProperty(r, '_manualDescartado', { value: m.st, enumerable: false, configurable: true, writable: true });
                    return;
                }
                guardarOrigAnaliseSf(r);
                Object.defineProperty(r, '_situacaoAntesManual', { value: r['Situação - Analise'], enumerable: false, configurable: true, writable: true });
                Object.defineProperty(r, '_analiseManual', { value: m, enumerable: false, configurable: true, writable: true });
                const jaAprovado = isAprovado(r['Situação - Analise']) && r['Data Aprovação'];
                r['Situação - Analise'] = m.st;
                if (isAprovado(m.st) && !jaAprovado) {
                    const dia = String(m.em || '').slice(0, 10) || isoDeData(new Date());
                    r['Data Aprovação'] = br(dia);
                    r['Mês Aprovação'] = mesDe(dia);
                    if (r._mesPlanilha) delete r._mesPlanilha['Mês Aprovação'];
                }
            });
        }
        // ---- Excluir análise/lead do BI (29/12/2026, só diretor) ----
        // Marca { ex: true, exEm } na mesma prospeccao/analises-manual (junto do status manual, se
        // houver). A linha sai do dataset inteiro — some das análises, cadastros, ranking, gerente —
        // mas fica guardada em analisesExcluidasLinhas pra poder RESTAURAR sem recarregar.
        // Quando o dataset é recarregado da planilha, a lista é zerada (as linhas vêm de novo).
        let analisesExcluidasLinhas = [];
        const marcaAnaliseDe = r => r && r._chaveAnalise ? (analisesManual[r._chaveAnalise] || (r._chaveHerdada && analisesManual[r._chaveHerdada])) : null;
        function separarAnalisesExcluidas() {
            const fica = [];
            (dataset || []).forEach(r => { const m = marcaAnaliseDe(r); if (m && m.ex) analisesExcluidasLinhas.push(r); else fica.push(r); });
            if (fica.length !== dataset.length) dataset = fica;
        }
        function zerarAnalisesExcluidas() { analisesExcluidasLinhas = []; }
        // Marca herdada da linha da planilha (PL-<ID>) passa de vez pra chave do FID na 1ª edição —
        // senão "Automático"/"Restaurar" apagaria só a do FID e a da planilha voltaria a valer.
        function migrarMarcaHerdada(chave) {
            const r = (dataset || []).concat(analisesExcluidasLinhas).find(x => x && x._chaveAnalise === chave);
            const pl = r && r._chaveHerdada;
            if (!pl || !analisesManual[pl]) return;
            if (!analisesManual[chave]) analisesManual[chave] = analisesManual[pl];
            delete analisesManual[pl];
            saveLocalSetting(`${appId}-analises-manual`, JSON.stringify(analisesManual));
            if (fbDb) docAnalisesManual().set({ marcas: { [chave]: analisesManual[chave], [pl]: firebase.firestore.FieldValue.delete() }, _updatedAt: Date.now() }, { merge: true })
                .catch(err => console.warn('Migrar marca da análise (nuvem):', err));
        }
        function excluirAnalise(chave, excluir) {
            if (!isDiretor) { showToast('Só o diretor pode excluir análises do BI.', true); return false; }
            migrarMarcaHerdada(chave);
            const atual = analisesManual[chave] || {};
            const del = firebase.firestore.FieldValue.delete();
            let nuvem;
            if (excluir) { analisesManual[chave] = Object.assign({}, atual, { ex: true, exEm: isoDeData(new Date()) }); nuvem = { ex: true, exEm: analisesManual[chave].exEm }; }
            else if (atual.st) { analisesManual[chave] = { st: atual.st, em: atual.em }; nuvem = { ex: del, exEm: del }; }
            else { delete analisesManual[chave]; nuvem = del; }
            saveLocalSetting(`${appId}-analises-manual`, JSON.stringify(analisesManual));
            if (fbDb) docAnalisesManual().set({ marcas: { [chave]: nuvem }, _updatedAt: Date.now() }, { merge: true })
                .catch(err => { console.warn('Excluir análise (nuvem):', err); showToast('Não foi possível salvar na nuvem — ficou neste navegador.', true); });
            if (typeof applyFilters === 'function' && appBooted) applyFilters();
            return true;
        }
        function definirStatusAnalise(chave, st) {
            if (!isDiretor) { showToast('Entre como diretor pra alterar o status da análise.', true); return false; }
            migrarMarcaHerdada(chave);
            const ex = analisesManual[chave] && analisesManual[chave].ex ? { ex: true, exEm: analisesManual[chave].exEm } : null;
            if (st) analisesManual[chave] = Object.assign({ st, em: isoDeData(new Date()), emTs: Date.now() }, ex || {}); else if (ex) analisesManual[chave] = ex; else delete analisesManual[chave];
            saveLocalSetting(`${appId}-analises-manual`, JSON.stringify(analisesManual));
            if (fbDb) docAnalisesManual().set({ marcas: { [chave]: st ? analisesManual[chave] : (ex ? { st: firebase.firestore.FieldValue.delete(), em: firebase.firestore.FieldValue.delete() } : firebase.firestore.FieldValue.delete()) }, _updatedAt: Date.now() }, { merge: true })
                .catch(err => { console.warn('Status da análise (nuvem):', err); showToast('Não foi possível salvar na nuvem — ficou neste navegador.', true); });
            if (typeof applyFilters === 'function' && appBooted) applyFilters();
            return true;
        }
        function startAnalisesManualSync() {
            if (!fbDb || analisesManualUnsub) return;
            analisesManualUnsub = docAnalisesManual().onSnapshot(snap => {
                if (snap.metadata && snap.metadata.fromCache && !snap.exists) return;
                const marcas = (snap.exists && snap.data() && snap.data().marcas) || {};
                if (JSON.stringify(marcas) === JSON.stringify(analisesManual)) return;
                analisesManual = marcas;
                saveLocalSetting(`${appId}-analises-manual`, JSON.stringify(analisesManual));
                if (typeof applyFilters === 'function' && appBooted) applyFilters();
            }, err => { analisesManualUnsub = null; console.warn('Status manual das análises:', err); });
        }
        function startAnalisesObsSync(user) {
            if (!user) { if (analisesObsUnsub) { analisesObsUnsub(); analisesObsUnsub = null; } analisesObs = {}; analisesObsCarregadas = false; return; }
            if (!fbDb || analisesObsUnsub) return;
            analisesObsUnsub = docAnalisesObs().onSnapshot(snap => {
                analisesObs = (snap.exists && snap.data() && snap.data().obs) || {};
                if (snap.metadata && snap.metadata.fromCache) return;
                analisesObsCarregadas = true;
                completarSituacaoAnalisesSf();
            }, err => { analisesObsUnsub = null; console.warn('Observações das análises:', err); });
        }
        // Observação escrita pelo diretor em cada análise (29/12/2026). Fica em privado/analises-notas
        // { notas: { chave: { txt, em } } } — só quem tem login lê. Chave = a mesma do status manual.
        let analisesNotas = {}, analisesNotasUnsub = null;
        const docAnalisesNotas = () => fbDb.collection('privado').doc('analises-notas');
        function startAnalisesNotasSync(user) {
            if (!user) { if (analisesNotasUnsub) { analisesNotasUnsub(); analisesNotasUnsub = null; } analisesNotas = {}; return; }
            if (!fbDb || analisesNotasUnsub) return;
            analisesNotasUnsub = docAnalisesNotas().onSnapshot(snap => {
                analisesNotas = (snap.exists && snap.data() && snap.data().notas) || {};
                if (typeof anRender === 'function' && document.getElementById('analisesModal') && !document.activeElement?.closest?.('.an-nota')) anRender();
            }, err => { analisesNotasUnsub = null; console.warn('Observações do diretor (análises):', err); });
        }
        function notaAnalise(r) {
            const k = r && r._chaveAnalise;
            const n = k && (analisesNotas[k] || (r._chaveHerdada && analisesNotas[r._chaveHerdada]));
            return n || null;
        }
        function salvarNotaAnalise(chave, txt) {
            if (!isDiretor || !fbDb) { showToast('Entre como diretor pra salvar observações.', true); return Promise.resolve(false); }
            txt = String(txt || '').trim().slice(0, 5000);
            const rN = (dataset || []).find(x => x && x._chaveAnalise === chave), plN = rN && rN._chaveHerdada;
            if (plN && analisesNotas[plN]) { delete analisesNotas[plN]; docAnalisesNotas().set({ notas: { [plN]: firebase.firestore.FieldValue.delete() } }, { merge: true }).catch(() => {}); }
            const valor = txt ? { txt, em: new Date().toISOString() } : null;
            if (valor) analisesNotas[chave] = valor; else delete analisesNotas[chave];
            return docAnalisesNotas().set({ notas: { [chave]: valor || firebase.firestore.FieldValue.delete() }, _updatedAt: Date.now() }, { merge: true })
                .then(() => true)
                .catch(err => { console.warn('Salvar observação:', err); showToast('Não foi possível salvar a observação (sem internet?).', true); return false; });
        }
        function obsAnalise(r) {
            const a = r && r._analiseSf;
            return (a && analisesObs[a.FID]) || '';
        }

        function updateSyncStatusUI(status) {
            const indicator = document.getElementById('syncIndicator');
            const text = document.getElementById('syncStatusText');
            if (!indicator || !text) return;

            if (isMockDataActive) {
                indicator.className = "h-2 w-2 rounded-full bg-amber-500 animate-pulse";
                text.textContent = "Modo de Demonstração Ativo (Simulação)";
                return;
            }

            const rate = parseInt(document.getElementById('autoRefreshSelect').value);
            if (rate === 0) {
                indicator.className = "h-2 w-2 rounded-full bg-slate-500";
                text.textContent = "Auto-atualização desativada";
                return;
            }

            if (status === "counting") {
                indicator.className = "h-2 w-2 rounded-full bg-brand-500 animate-pulse";
                text.textContent = `Sincronizado. Nova verificação em ${secondsLeft}s`;
            } else if (status === "error") {
                indicator.className = "h-2 w-2 rounded-full bg-rose-500 animate-bounce";
                text.textContent = "Falha ao conectar à planilha";
                esconderBootLoading();
            }
        }

        function changeRefreshRate(val) {
            saveLocalSetting(`${appId}-refresh-rate`, val);
            startAutoRefreshTimer();
            const label = val === '0' ? 'desativada' : `${val}s`;
            showToast(`Frequência de atualização: ${label}`);
        }

        // Restaura a frequência salva (mantém a preferência entre sessões)
        function restoreRefreshRate() {
            const saved = localStorage.getItem(`${appId}-refresh-rate`);
            if (saved !== null) {
                const sel = document.getElementById('autoRefreshSelect');
                if (sel) sel.value = saved;
            }
        }

        // === SINCRONIZAÇÃO FULL-TIME: atualiza ao voltar o foco e ao reconectar ===
        // Navegadores congelam timers em abas em segundo plano (ex: TV/monitor);
        // ao reexibir a aba, força uma atualização imediata para nunca ficar defasado.
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && !isMockDataActive && googleSheetsUrl) {
                silentFetchFromGoogleSheets();
                startAutoRefreshTimer();
            }
        });
        window.addEventListener('online', () => {
            if (!isMockDataActive && googleSheetsUrl) {
                silentFetchFromGoogleSheets();
                startAutoRefreshTimer();
            }
        });
        window.addEventListener('focus', () => {
            if (!isMockDataActive && googleSheetsUrl) silentFetchFromGoogleSheets();
        });
        // =========================================================================

        function processData() {
            populateDynamicFilters();
            applyFilters();
        }

        function populateDynamicFilters() {
            alinharMesesComerciaisPorData(dataset);
            const corretores = new Set();
            const construtoras = new Set();
            const empreendimentos = new Set();
            const meses = new Set();
            const anos = new Set();

            dataset.forEach(row => {
                if (row.Corretor) corretores.add(row.Corretor);
                if (row.Construtora) construtoras.add(row.Construtora);
                if (row.Empreendimento) empreendimentos.add(row.Empreendimento);
                if (row['Mês Cadastro']) meses.add(row['Mês Cadastro']);
                if (row['Mês Ganho']) meses.add(row['Mês Ganho']);

                const dateCad = parseDate(row['Data Cadastro']);
                if (dateCad) {
                    anos.add(dateCad.getFullYear());
                }
            });

            const selCorretor = document.getElementById('filterCorretor').value;
            const selEquipe = document.getElementById('filterEquipe').value;
            const selConstrutora = document.getElementById('filterConstrutora').value;
            const selEmpreendimento = document.getElementById('filterEmpreendimento').value;
            const selMesesAntes = getSelectedMeses();
            const selAno = document.getElementById('filterAno').value;

            fillCorretorSelect(selCorretor);
            // As opções do filtro vêm dos vínculos atuais do organograma, não do campo legado
            // Equipe da planilha. Assim o seletor e os cálculos usam a mesma fonte de verdade.
            fillSelect('filterEquipe', getConfiguredRankingTeams(), "Todas as equipes", selEquipe);
            fillSelect('filterConstrutora', Array.from(construtoras).sort(), "Todas as construtoras", selConstrutora);
            fillSelect('filterEmpreendimento', Array.from(empreendimentos).sort(), "Todos os empreendimentos", selEmpreendimento);
            fillMultiSelect('filterMes', Array.from(meses), selMesesAntes);
            fillSelect('filterAno', Array.from(anos).sort((a,b)=>b-a), "Todos", selAno);

            renderMesComercialPills();
            renderSemanaPills();
        }

        
