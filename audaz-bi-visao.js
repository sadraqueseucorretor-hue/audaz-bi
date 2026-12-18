        // ====== VISÃO GERAL (página inicial — 26/11/2026) ======
        // Painel regional numa tela só: período (mês comercial), estrutura, KPIs com comparação ao mês
        // anterior, meta regional, gestores, composição de cada equipe (integrantes + funil + VGV),
        // ranking de equipes, saúde da regional, próximas ações e próximas visitas.
        // Tudo calculado direto da base (planilha + Agenda + Prospecção), por MÊS COMERCIAL, sem
        // depender dos filtros do Painel — a Visão Geral é sempre a regional inteira.
        let visaoMesSel = null;      // 'Novembro/2026'
        let visaoEquipeSel = null;   // id do gerente da aba aberta em "Composição das equipes"

        function visaoMesesOrdenados() {
            return (mesesComerciais || []).filter(m => m && m.inicio && m.fim).slice().sort((a, b) => a.inicio.localeCompare(b.inicio));
        }
        function visaoMesAtual() {
            const lista = visaoMesesOrdenados();
            const chave = m => `${m.nome}/${m.ano}`;
            if (visaoMesSel && lista.some(m => chave(m) === visaoMesSel)) return lista.find(m => chave(m) === visaoMesSel);
            const atual = getMesComercialAtualPorData();
            const m = atual && lista.find(x => x.nome === atual.nome && x.ano === atual.ano);
            return m || lista[lista.length - 1] || null;
        }
        function visaoMesAnterior(mes) {
            const lista = visaoMesesOrdenados();
            const i = lista.findIndex(m => m.nome === mes.nome && m.ano === mes.ano);
            return i > 0 ? lista[i - 1] : null;
        }
        function setVisaoMes(v) { visaoMesSel = v; renderVisaoGeral(); }
        function visaoSelecionarEquipe(id, rolar) {
            visaoEquipeSel = id; renderVisaoGeral();
            if (rolar) { const el = document.getElementById('visaoComposicao'); if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
        }

        const visaoBateMes = (valor, mes) => !!valor && normalizeMes(String(valor)) === mes.nome && (getMesAno(String(valor)) || mes.ano) === mes.ano;
        const visaoIso = d => d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '';
        const visaoNaJanela = (d, mes) => { const iso = visaoIso(d); return !!iso && iso >= mes.inicio && iso <= mes.fim; };

        // Clientes por trás de cada número do resumo por corretor (17/12/2026): mesmos critérios
        // de visaoMetricas, só que devolvendo as linhas. Só diretor (igual aos números do organograma).
        function visaoLinhasPessoas(nomes, k, mes) {
            const chaves = new Set(nomes.map(orgPersonKey)), dela = r => r && r.Corretor && chaves.has(orgPersonKey(r.Corretor));
            if (k === 'leads') return (prospeccaoDataset || []).filter(r => dela(r) && visaoBateMes(r._MesComercialNorm, mes));
            if (k === 'agendamentos') return (typeof agendaDataset !== 'undefined' ? agendaDataset : []).filter(r => dela(r) && visaoNaJanela(parseDate(agendaDateForMetric(r, 'agendamentos')), mes));
            if (k === 'visitas') return (typeof agendaDataset !== 'undefined' ? agendaDataset : []).filter(r => dela(r) && isCompareceu(r) && visaoNaJanela(parseDate(agendaDateForMetric(r, 'compareceu')), mes));
            if (k === 'analises') return (dataset || []).filter(r => dela(r) && visaoBateMes(r['Mês Cadastro'], mes));
            if (k === 'aprovacoes') return (dataset || []).filter(r => dela(r) && isAprovado(r['Situação - Analise']) && visaoBateMes(r['Mês Aprovação'] || (r['Data Aprovação'] ? '' : r['Mês Cadastro']), mes));
            return (dataset || []).filter(r => dela(r) && isVendaModo(r) && visaoBateMes(r['Mês Ganho'], mes));
        }
        const VISAO_ROT_ETAPA = { leads: 'Leads', agendamentos: 'Agendamentos', visitas: 'Visitas', analises: 'Pastas (análises)', aprovacoes: 'Aprovações', vendas: 'Vendas', vgv: 'Vendas (VGV)' };
        function visaoAbrirClientes(ev, el) {
            if (ev) ev.stopPropagation();
            if (!isDiretor) return;
            const mes = visaoMesAtual(); if (!mes) return;
            const nomes = el.dataset.vgPessoas.split('|').filter(Boolean), k = el.dataset.vgEtapa;
            const rows = visaoLinhasPessoas(nomes, k === 'vgv' ? 'vendas' : k, mes);
            showDetailModal({
                label1: nomes.length > 1 ? 'Equipe' : 'Corretor', label2: 'Etapa do Funil',
                nome: el.dataset.vgTitulo || nomes[0], dataStr: `${VISAO_ROT_ETAPA[k] || k} — ${mes.nome}/${mes.ano}`,
                rows, showCorretor: nomes.length > 1,
                totalLabel: `${rows.length} ${rows.length === 1 ? 'cliente' : 'clientes'}`
            });
        }

        // Números do mês: total da regional e por equipe (vínculo corretor → gerente → equipe do organograma).
        function visaoMetricas(mes) {
            const zero = () => ({ leads: 0, agendamentos: 0, visitas: 0, analises: 0, aprovacoes: 0, vendas: 0, vgv: 0 });
            const tot = zero(), porEquipe = {}, porPessoa = {}, vendedores = new Set();
            if (!mes) return { tot, porEquipe, porPessoa, vendedores };
            const eqDe = nome => (nome && getRankingTeamForBroker(nome)) || null;
            let pessoaAtual = null; // corretor da linha em processamento — alimenta o resumo por corretor
            const add = (eq, k, v = 1) => { tot[k] += v; if (eq) (porEquipe[eq] = porEquipe[eq] || zero())[k] += v; if (pessoaAtual) (porPessoa[pessoaAtual] = porPessoa[pessoaAtual] || zero())[k] += v; };
            (dataset || []).forEach(r => {
                const eq = eqDe(r.Corretor); pessoaAtual = r.Corretor ? orgPersonKey(r.Corretor) : null;
                if (visaoBateMes(r['Mês Cadastro'], mes)) add(eq, 'analises');
                if (isAprovado(r['Situação - Analise']) && visaoBateMes(r['Mês Aprovação'] || (r['Data Aprovação'] ? '' : r['Mês Cadastro']), mes)) add(eq, 'aprovacoes');
                if (isVendaModo(r) && visaoBateMes(r['Mês Ganho'], mes)) {
                    add(eq, 'vendas'); add(eq, 'vgv', getVGV(r));
                    if (r.Corretor) vendedores.add(orgPersonKey(r.Corretor));
                }
            });
            (typeof agendaDataset !== 'undefined' ? agendaDataset : []).forEach(r => {
                const eq = eqDe(r.Corretor); pessoaAtual = r.Corretor ? orgPersonKey(r.Corretor) : null;
                if (visaoNaJanela(parseDate(agendaDateForMetric(r, 'agendamentos')), mes)) add(eq, 'agendamentos');
                if (isCompareceu(r) && visaoNaJanela(parseDate(agendaDateForMetric(r, 'compareceu')), mes)) add(eq, 'visitas');
            });
            (prospeccaoDataset || []).forEach(r => { pessoaAtual = r.Corretor ? orgPersonKey(r.Corretor) : null; if (visaoBateMes(r._MesComercialNorm, mes)) add(eqDe(r.Corretor), 'leads'); });
            return { tot, porEquipe, porPessoa, vendedores };
        }

        // Estrutura ativa do organograma: gerentes na ordem definida + integrantes de cada um.
        function visaoEstrutura() {
            const ativos = new Set(getActiveCorretores().filter(n => !orgPessoaInativa(n)).map(orgPersonKey));
            const gerentes = orgGerentesAtivos().filter(m => ativos.has(orgPersonKey(m.name)));
            return gerentes.map((m, i) => ({
                manager: m,
                cor: orgCorGerente(m, i),
                equipe: (m.equipe && (canonicalRankingTeamName(m.equipe) || m.equipe)) || m.name,
                brokers: organograma.filter(n => n.role !== 'Gerente' && ativos.has(orgPersonKey(n.name)) && orgGerenteEfetivo(n, gerentes) === m.id)
                    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
            }));
        }

        function visaoDelta(atual, anterior, temAnterior) {
            if (!temAnterior) return '';
            if (!anterior) return atual ? '<span class="vg-delta vg-up"><i class="fa-solid fa-arrow-up"></i> novo</span>' : '';
            const p = Math.round((atual - anterior) / anterior * 100);
            if (!p) return '<span class="vg-delta vg-eq">= mês anterior</span>';
            return `<span class="vg-delta ${p > 0 ? 'vg-up' : 'vg-down'}"><i class="fa-solid fa-arrow-${p > 0 ? 'up' : 'down'}"></i> ${p > 0 ? '+' : ''}${p}%</span>`;
        }
        const visaoNum = n => String(n).padStart(2, '0');
        const visaoBRL = v => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(v || 0);

        function renderVisaoGeral() {
            const root = document.getElementById('visaoRoot'); if (!root) return;
            const mes = visaoMesAtual();
            if (!mes) { root.innerHTML = '<p class="text-sm text-slate-500 p-8 text-center">Cadastre os meses comerciais pra ver a Visão Geral.</p>'; return; }
            const ant = visaoMesAnterior(mes);
            const M = visaoMetricas(mes), A = visaoMetricas(ant);
            const temAnt = !!ant;
            const estrutura = visaoEstrutura();
            const totalIntegrantes = estrutura.reduce((s, t) => s + t.brokers.length, 0);
            const totalPessoas = estrutura.length + totalIntegrantes;
            // Produtividade = integrantes ativos (gerente incluído) com ao menos uma venda no mês — mesma regra do Ranking de Equipes.
            estrutura.forEach(t => {
                const pessoas = [t.manager, ...t.brokers];
                t.produtivos = pessoas.filter(p => M.vendedores.has(orgPersonKey(p.name))).length;
                t.pessoas = pessoas.length;
                t.pct = t.pessoas ? Math.round(t.produtivos / t.pessoas * 100) : 0;
                t.m = M.porEquipe[t.equipe] || { leads: 0, agendamentos: 0, visitas: 0, analises: 0, aprovacoes: 0, vendas: 0, vgv: 0 };
                t.a = A.porEquipe[t.equipe] || { vgv: 0 };
            });
            const produtivosReg = estrutura.reduce((s, t) => s + t.produtivos, 0);
            const pctReg = totalPessoas ? Math.round(produtivosReg / totalPessoas * 100) : 0;
            const metaVgv = Number(metasMensais && metasMensais.vgv) || 0;
            const pctMeta = metaVgv ? Math.round(M.tot.vgv / metaVgv * 100) : 0;
            if (!estrutura.some(t => t.manager.id === visaoEquipeSel)) visaoEquipeSel = estrutura[0]?.manager.id || null;
            const sel = estrutura.find(t => t.manager.id === visaoEquipeSel);
            const chaveMes = `${mes.nome}/${mes.ano}`;

            // ---- Topo: título + período ----
            const opcoesMes = visaoMesesOrdenados().slice().reverse().map(m => `<option value="${m.nome}/${m.ano}" ${`${m.nome}/${m.ano}` === chaveMes ? 'selected' : ''}>${m.nome} / ${m.ano}</option>`).join('');
            const topo = `<div class="flex flex-wrap items-center justify-between gap-3">
                <div class="text-[11px] sm:text-xs font-bold tracking-[.25em] text-slate-400 uppercase">Painel Regional <span class="text-slate-600 mx-1.5">•</span> Direcional Engenharia</div>
                <label class="vg-card flex items-center gap-3 !py-2 !px-3 text-xs"><span class="text-slate-400">Período:</span>
                    <select onchange="setVisaoMes(this.value)" class="bg-transparent text-white font-bold outline-none cursor-pointer">${opcoesMes}</select></label>
            </div>`;

            // ---- Regional + estrutura ----
            const stat = (ico, val, rot, ouro) => `<div class="flex items-center gap-3 min-w-0"><i class="fa-solid ${ico} text-2xl ${ouro ? 'text-amber-400' : 'text-sky-400'}"></i><div><div class="text-3xl font-black text-white leading-none tabular-nums">${val}</div><div class="text-[11px] text-slate-400 mt-1">${rot}</div></div></div>`;
            const regional = `<div class="grid grid-cols-1 xl:grid-cols-[1.1fr_1fr] gap-4">
                <div class="vg-regional">
                    <div class="shrink-0 vg-regional-foto">${corretorAvatarInner('Sadraque Ribeiro', 'h-24 w-24', 'text-2xl')}</div>
                    <div class="min-w-0"><div class="text-[11px] font-extrabold tracking-[.2em] text-amber-400">REGIONAL</div>
                        <div class="text-2xl sm:text-3xl font-black text-white leading-tight">Sadraque Ribeiro</div>
                        <div class="text-sm text-slate-300 mt-0.5">Gerente Regional</div>
                        <div class="text-xs text-slate-400 mt-1"><i class="fa-solid fa-people-group text-sky-400 mr-1"></i>Audaz Squad</div></div>
                </div>
                <div class="vg-card grid grid-cols-2 sm:grid-cols-4 gap-4 items-center">
                    ${stat('fa-user-tie', visaoNum(estrutura.length), 'Gestores')}
                    ${stat('fa-users', visaoNum(totalIntegrantes), 'Corretores')}
                    ${stat('fa-people-group', visaoNum(totalPessoas), 'Pessoas')}
                    ${stat('fa-bullseye', pctReg + '%', 'Produtivos', true)}
                </div>
            </div>`;

            // ---- KPIs na ordem do funil: feito · meta do mês · ideal até hoje (17/12/2026) ----
            // Ideal hoje = meta × dias úteis já corridos ÷ dias úteis do mês comercial (domingo não
            // conta, igual ao Ritmo do Mês). Mês fechado = meta cheia; mês futuro = 0. A Visão Geral é
            // sempre a regional inteira, então usa as metas gerais (botão "Metas" da barra lateral).
            const duEntre = (ini, fim) => { let n = 0; const d = new Date(ini); while (d <= fim) { if (d.getDay() !== 0) n++; d.setDate(d.getDate() + 1); } return n; };
            const iniMes = new Date(mes.inicio + 'T00:00:00'), fimMes = new Date(mes.fim + 'T00:00:00');
            const hojeV = new Date(); hojeV.setHours(0, 0, 0, 0);
            const duTotal = Math.max(1, duEntre(iniMes, fimMes));
            const duFeitos = hojeV < iniMes ? 0 : hojeV > fimMes ? duTotal : duEntre(iniMes, hojeV);
            const fracIdeal = duFeitos / duTotal;
            const kpi = (ico, rot, feito, metaK, chaveA, dinheiro) => {
                const meta = Number(metasMensais && metasMensais[metaK]) || 0;
                const ideal = meta ? (dinheiro ? Math.round(meta * fracIdeal) : Math.ceil(meta * fracIdeal)) : 0;
                const fmt = v => dinheiro ? visaoBRL(v) : visaoNum(v);
                const fmtCurto = v => !dinheiro ? String(v) : v >= 1e6 ? `R$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} mi` : v >= 1e3 ? `R$ ${Math.round(v / 1e3)} mil` : visaoBRL(v);
                const pct = meta ? Math.min(100, feito / meta * 100) : 0;
                const pIdeal = meta ? Math.min(100, ideal / meta * 100) : 0;
                let status;
                if (!meta) status = '<span class="vg-st vg-st-neutro">Sem meta cadastrada</span>';
                else if (feito >= meta) status = '<span class="vg-st vg-st-ok"><i class="fa-solid fa-check"></i> Meta batida</span>';
                else if (feito >= ideal) status = `<span class="vg-st vg-st-ok"><i class="fa-solid fa-arrow-up"></i> No ritmo${feito > ideal ? ` · +${fmtCurto(feito - ideal)}` : ''}</span>`;
                else status = `<span class="vg-st ${feito >= ideal * 0.8 ? 'vg-st-atencao' : 'vg-st-alerta'}" title="Faltam ${fmtCurto(ideal - feito)} para chegar no ideal de hoje"><i class="fa-solid fa-arrow-down"></i> ${fmtCurto(ideal - feito)} abaixo do ideal</span>`;
                return `<div class="vg-card vg-kpi vg-kpi-meta">
                    <div class="flex items-center justify-between gap-2"><span class="flex items-center gap-2 text-[12px] text-slate-300"><i class="fa-solid ${ico} text-slate-400"></i>${rot}</span>${visaoDelta(feito, A.tot[chaveA], temAnt)}</div>
                    <div class="${dinheiro ? 'text-2xl' : 'text-3xl'} font-black text-white mt-1 tabular-nums leading-tight">${fmt(feito)}</div>
                    <div class="vg-kpi-barra" title="Feito ${fmtCurto(feito)} · ideal hoje ${fmtCurto(ideal)} · meta ${fmtCurto(meta)}"><span style="width:${pct}%"></span>${meta ? `<i style="left:${pIdeal}%"></i>` : ''}</div>
                    <div class="vg-kpi-linhas"><div><small>Meta</small><b>${meta ? fmtCurto(meta) : '—'}</b></div><div><small>Ideal hoje</small><b>${meta ? fmtCurto(ideal) : '—'}</b></div></div>
                    ${status}
                </div>`;
            };
            const kpis = `<div class="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-[1fr_1fr_1fr_1fr_1fr_1.4fr] gap-3">
                ${kpi('fa-calendar-check', 'Agendamentos', M.tot.agendamentos, 'agendamentos', 'agendamentos')}
                ${kpi('fa-eye', 'Visitas', M.tot.visitas, 'compareceu', 'visitas')}
                ${kpi('fa-folder-open', 'Pastas', M.tot.analises, 'analises', 'analises')}
                ${kpi('fa-file-circle-check', 'Aprovações', M.tot.aprovacoes, 'aprovacoes', 'aprovacoes')}
                ${kpi('fa-key', 'Vendas', M.tot.vendas, 'vendas', 'vendas')}
                ${kpi('fa-coins', 'VGV', M.tot.vgv, 'vgv', 'vgv', true)}
            </div>
            <div class="text-[11px] text-slate-500 -mt-1 flex flex-wrap gap-x-4 gap-y-1"><span><i class="fa-regular fa-clock mr-1"></i>Dia útil ${duFeitos} de ${duTotal} do mês comercial (${Math.round(fracIdeal * 100)}%)</span><span><span class="inline-block w-0.5 h-2.5 bg-white/80 align-middle mr-1"></span>traço na barra = onde você deveria estar hoje</span>${isDiretor ? '<button onclick="abrirMetasGerais()" class="text-slate-400 hover:text-white underline underline-offset-2"><i class="fa-solid fa-bullseye mr-1"></i>Editar metas</button>' : ''}</div>`;

            // ---- Placar do mês (17/12/2026): meta · deveríamos estar hoje · realizado · defasagem ----
            // Mesmos números dos cartões acima, em tabela. Defasagem = realizado − ideal de hoje
            // (% sobre o ideal). Verde = no ritmo ou acima; vermelho = abaixo do ideal.
            const fmtMi = v => v >= 1e6 ? `R$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} mi` : v >= 1e3 ? `R$ ${Math.round(v / 1e3).toLocaleString('pt-BR')} mil` : visaoBRL(v);
            const fmtQ = v => String(v).padStart(2, '0');
            const placarLinha = (ico, rot, feito, metaK, dinheiro) => {
                const meta = Number(metasMensais && metasMensais[metaK]) || 0;
                const ideal = meta ? (dinheiro ? Math.round(meta * fracIdeal) : Math.ceil(meta * fracIdeal)) : 0;
                const f = dinheiro ? fmtMi : fmtQ;
                const gap = feito - ideal, pct = ideal ? Math.round(gap / ideal * 100) : 0;
                const cls = !meta ? 'vg-pl-neutro' : gap >= 0 ? 'vg-pl-ok' : 'vg-pl-ruim';
                const defas = !meta ? '<span class="text-slate-500">Sem meta</span>'
                    : `<span class="vg-pl-gap ${cls}"><i class="fa-solid ${gap >= 0 ? 'fa-arrow-up' : 'fa-arrow-down'}"></i><b>${gap >= 0 ? '+' : '-'}${dinheiro ? fmtMi(Math.abs(gap)) : fmtQ(Math.abs(gap))}</b><small>(${pct >= 0 ? '+' : ''}${pct}%)</small></span>`;
                return `<tr><td><span class="flex items-center gap-2.5"><i class="fa-solid ${ico} w-5 text-center text-slate-300"></i>${rot}</span></td>
                    <td>${meta ? f(meta) : '—'}</td><td class="vg-pl-ideal">${meta ? f(ideal) : '—'}</td><td class="vg-pl-real ${cls}">${f(feito)}</td><td class="vg-pl-defas">${defas}</td></tr>`;
            };
            // Minimizar (17/12/2026): preferência do navegador; minimizado mostra só a linha-resumo.
            let placarMin = false; try { placarMin = localStorage.getItem(`${appId}-visao-placar-min`) === '1'; } catch (e) {}
            const plItens = [['agendamentos', 'agendamentos'], ['visitas', 'compareceu'], ['analises', 'analises'], ['aprovacoes', 'aprovacoes'], ['vendas', 'vendas'], ['vgv', 'vgv']]
                .map(([k, mk]) => { const meta = Number(metasMensais && metasMensais[mk]) || 0; return meta ? M.tot[k] >= (k === 'vgv' ? Math.round(meta * fracIdeal) : Math.ceil(meta * fracIdeal)) : null; }).filter(v => v !== null);
            const plAbaixo = plItens.filter(v => !v).length;
            const plResumo = !plItens.length ? 'sem metas cadastradas' : plAbaixo ? `<span class="text-rose-300">${plAbaixo} de ${plItens.length} indicadores abaixo do ideal de hoje</span>` : '<span class="text-emerald-300">todos os indicadores no ritmo</span>';
            const placar = `<div class="vg-card p-0 overflow-hidden" id="visaoPlacar">
                <button type="button" class="vg-pl-topo" onclick="visaoAlternarPlacar()" aria-expanded="${!placarMin}"><span class="text-[13px] font-black tracking-wider text-white uppercase"><i class="fa-solid fa-table-list text-sky-400 mr-2"></i>Placar do mês</span><span class="text-[11px] font-semibold text-slate-400 flex items-center gap-2">${plResumo}<span class="vg-pl-tog">${placarMin ? 'Expandir' : 'Minimizar'}<i class="fa-solid ${placarMin ? 'fa-chevron-down' : 'fa-chevron-up'} ml-1.5"></i></span></span></button>
                <div class="overflow-x-auto ${placarMin ? 'hidden' : ''}"><table class="vg-placar">
                <thead><tr><th>Indicador</th><th>Meta<br>do mês</th><th class="vg-pl-ideal">Deveríamos<br>estar hoje</th><th class="vg-pl-real">Realizado<br>até hoje</th><th>Defasagem</th></tr></thead>
                <tbody>
                ${placarLinha('fa-calendar-days', 'Agendamentos', M.tot.agendamentos, 'agendamentos')}
                ${placarLinha('fa-user-group', 'Visitas', M.tot.visitas, 'compareceu')}
                ${placarLinha('fa-folder-open', 'Pastas', M.tot.analises, 'analises')}
                ${placarLinha('fa-circle-check', 'Aprovações', M.tot.aprovacoes, 'aprovacoes')}
                ${placarLinha('fa-key', 'Vendas', M.tot.vendas, 'vendas')}
                ${placarLinha('fa-coins', 'VGV', M.tot.vgv, 'vgv', true)}
                </tbody></table></div></div>`;

            // ---- Estrutura gerencial ----
            const gestores = `<div class="vg-titulo-faixa"><span>Estrutura Gerencial – ${visaoNum(estrutura.length)} Gestores</span></div>
                <div class="grid gap-3" style="grid-template-columns:repeat(auto-fit,minmax(175px,1fr))">${estrutura.map(t => {
                    const barra = t.pct >= 50 ? 'bg-emerald-500' : t.pct > 0 ? 'bg-amber-400' : 'bg-slate-600';
                    return `<button type="button" onclick="visaoSelecionarEquipe('${orgEsc(t.manager.id)}', true)" class="vg-gestor text-left ${t.manager.id === visaoEquipeSel ? 'vg-gestor-sel' : ''}" style="--cor:${t.cor}">
                        <div class="flex items-center gap-2.5"><span class="vg-gestor-foto shrink-0">${corretorAvatarInner(t.manager.name, 'h-12 w-12', 'text-xs')}</span>
                            <div class="min-w-0"><div class="text-[13px] font-extrabold text-white leading-tight break-words">${orgEsc(t.manager.name)}</div><div class="text-[11px] text-slate-400">Gerente de Equipe</div></div></div>
                        <div class="text-center mt-2.5"><span class="vg-equipe-chip">${orgEsc(t.equipe)}</span></div>
                        <div class="text-[12px] text-slate-300 mt-2"><i class="fa-solid fa-user-group text-slate-400 mr-1"></i>${t.brokers.length} ${t.brokers.length === 1 ? 'integrante' : 'integrantes'}</div>
                        <div class="flex items-center justify-between text-[11px] text-slate-400 mt-2">Produtividade<b class="text-white text-xs">${t.pct}%</b></div>
                        <div class="h-1.5 rounded-full bg-slate-800 overflow-hidden mt-1" title="${t.produtivos} de ${t.pessoas} (gerente incluído) com venda no mês"><div class="h-full rounded-full ${barra}" style="width:${t.pct}%"></div></div>
                    </button>`;
                }).join('')}</div>`;

            // ---- Composição das equipes (abas) ----
            let composicao = '';
            if (sel) {
                const membros = [sel.manager, ...sel.brokers];
                const funil = [['fa-users', 'Leads', sel.m.leads], ['fa-calendar-check', 'Agendamentos', sel.m.agendamentos], ['fa-eye', 'Visitas', sel.m.visitas], ['fa-file-circle-check', 'Aprovações', sel.m.aprovacoes], ['fa-key', 'Vendas', sel.m.vendas]];
                const metaVd = getMetaEquipe(sel.equipe, 'vdMes');
                const pctVd = metaVd ? Math.round(sel.m.vendas / metaVd * 100) : 0;
                const circ = 2 * Math.PI * 34;
                // Resumo de cada integrante no mês (17/12/2026): mesmos números do topo, por pessoa,
                // + dias sem documentação. Diretor clica na linha e abre o raio-x da pessoa.
                const zeroP = { leads: 0, agendamentos: 0, visitas: 0, analises: 0, aprovacoes: 0, vendas: 0, vgv: 0 };
                const linhasP = membros.map(p => ({ p, m: M.porPessoa[orgPersonKey(p.name)] || zeroP, doc: (typeof orgUltimasAtividades === 'function' ? orgUltimasAtividades([p.name])[3] : null) }))
                    .sort((a, b) => (b.p === sel.manager) - (a.p === sel.manager) || b.m.vgv - a.m.vgv || b.m.vendas - a.m.vendas || b.m.analises - a.m.analises || b.m.agendamentos - a.m.agendamentos);
                const pessoasAttr = ns => orgEsc(ns.join('|'));
                const celClic = (v, k, ns, tit, txt) => v && isDiretor ? `<td class="vg-num-clic${k === 'vgv' ? ' whitespace-nowrap' : ''}" data-vg-etapa="${k}" data-vg-pessoas="${pessoasAttr(ns)}" data-vg-titulo="${orgEsc(tit)}" onclick="visaoAbrirClientes(event, this)" title="Ver os clientes">${txt}</td>` : `<td class="${v ? '' : 'vg-zero'}${k === 'vgv' ? ' whitespace-nowrap' : ''}">${txt}</td>`;
                const celN = (v, k, p) => celClic(v, k, [p.name], p.name, v);
                const somaP = k => linhasP.reduce((t, x) => t + x.m[k], 0);
                const resumoCorretores = `<div class="mt-3">
                    <div class="flex flex-wrap items-baseline justify-between gap-2 mb-2"><div class="text-[13px] font-bold text-white">Resumo de cada corretor – ${orgEsc(sel.equipe)}</div><div class="text-[10px] text-slate-500">${mes.nome}/${mes.ano}${isDiretor ? ' · clique num número para ver os clientes, ou no nome para o raio-x' : ''}</div></div>
                    <div class="orx-tabela-wrap overflow-x-auto"><table class="orx-tabela vg-resumo-tabela"><thead><tr><th>Pessoa</th><th>Leads</th><th>Agend.</th><th>Visitas</th><th>Pastas</th><th>Aprov.</th><th>Vendas</th><th>VGV</th><th title="Dias desde a última documentação (análise) subida">Sem doc</th></tr></thead><tbody>
                    ${linhasP.map(({ p, m, doc }) => `<tr ${isDiretor ? `onclick="abrirRaioXCorretor(${orgEsc(JSON.stringify(p.name))})" title="Abrir o raio-x de ${orgEsc(p.name)}"` : 'style="cursor:default"'}>
                        <td><span class="flex items-center gap-2 min-w-0">${corretorAvatarInner(p.name, 'h-6 w-6', 'text-[8px]')}<span class="min-w-0"><span class="block truncate text-slate-100">${orgEsc(p.name)}</span><span class="block text-[10px] text-slate-500">${orgEsc(p.role === 'Gerente' ? 'Gerente' : (p.role || 'Corretor'))}</span></span></span></td>
                        ${['leads', 'agendamentos', 'visitas', 'analises', 'aprovacoes', 'vendas'].map(k => celN(m[k], k, p)).join('')}
                        ${celClic(m.vgv, 'vgv', [p.name], p.name, m.vgv ? visaoBRL(m.vgv) : '—')}
                        <td class="${doc ? doc.cls : ''}"><b>${!doc || doc.dias === null ? '—' : doc.dias === 0 ? 'hoje' : doc.dias + 'd'}</b></td></tr>`).join('')}
                    </tbody><tfoot><tr><td>Total da equipe</td>${['leads', 'agendamentos', 'visitas', 'analises', 'aprovacoes', 'vendas'].map(k => celClic(somaP(k), k, linhasP.map(x => x.p.name), 'Equipe ' + sel.equipe, somaP(k))).join('')}${celClic(somaP('vgv'), 'vgv', linhasP.map(x => x.p.name), 'Equipe ' + sel.equipe, visaoBRL(somaP('vgv')))}<td></td></tr></tfoot></table></div>
                </div>`;
                composicao = `<div id="visaoComposicao" class="vg-card scroll-mt-4">
                    <div class="text-sm font-black tracking-wider text-white uppercase mb-3">Composição das Equipes</div>
                    <div class="flex gap-1.5 overflow-x-auto pb-1">${estrutura.map(t => `<button type="button" onclick="visaoSelecionarEquipe('${orgEsc(t.manager.id)}')" class="vg-aba ${t === sel ? 'vg-aba-sel' : ''}">${orgEsc(t.equipe)} (${t.brokers.length})</button>`).join('')}</div>
                    <div class="grid grid-cols-1 lg:grid-cols-3 gap-3 mt-3">
                        <div class="vg-sub">
                            <div class="flex items-center gap-2.5 mb-2"><i class="fa-solid fa-people-group text-2xl" style="color:${sel.cor}"></i><div><div class="text-base font-black text-white">Equipe ${orgEsc(sel.equipe)}</div><div class="text-[11px] text-slate-400">Gestor: ${orgEsc(sel.manager.name)}</div></div></div>
                            <div class="space-y-1 max-h-56 overflow-y-auto pr-1">${membros.map(p => {
                                const vendeu = M.vendedores.has(orgPersonKey(p.name));
                                return `<div class="flex items-center gap-2 py-1 border-b border-slate-800/60 last:border-0"><span class="shrink-0">${corretorAvatarInner(p.name, 'h-7 w-7', 'text-[9px]')}</span><div class="min-w-0 flex-1"><div class="text-[12px] text-slate-100 truncate">${orgEsc(p.name)}</div><div class="text-[10px] text-slate-500">${orgEsc(p.role === 'Gerente' ? 'Gerente' : (p.role || 'Corretor'))}${vendeu ? ' · <span class="text-amber-300">vendeu no mês</span>' : ''}</div></div><span class="text-[10px] font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-full px-2 py-0.5"><span class="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400 mr-1 align-middle"></span>Ativo</span></div>`;
                            }).join('')}</div>
                        </div>
                        <div class="vg-sub">
                            <div class="text-[13px] font-bold text-white mb-2">Funil da Equipe – ${orgEsc(sel.equipe)}</div>
                            <div class="space-y-1.5">${funil.map(([ico, rot, v], i) => `<div class="vg-funil" style="margin:0 ${i * 5}%; opacity:${1 - i * 0.06}"><span><i class="fa-solid ${ico} mr-2"></i>${rot}</span><b class="tabular-nums">${visaoNum(v)}</b></div>`).join('')}</div>
                        </div>
                        <div class="vg-sub">
                            <div class="text-[13px] text-slate-300">VGV da Equipe</div>
                            <div class="text-3xl font-black text-white mt-1">${visaoBRL(sel.m.vgv)}</div>
                            <div class="mt-1">${visaoDelta(sel.m.vgv, sel.a.vgv, temAnt) || '<span class="text-[11px] text-slate-500">—</span>'}${temAnt ? ' <span class="text-[10px] text-slate-500">vs. mês anterior</span>' : ''}</div>
                            <div class="flex items-center gap-4 mt-3">
                                <svg viewBox="0 0 80 80" class="h-24 w-24 shrink-0 -rotate-90"><circle cx="40" cy="40" r="34" fill="none" stroke="#1e293b" stroke-width="8"/><circle cx="40" cy="40" r="34" fill="none" stroke="#22c55e" stroke-width="8" stroke-linecap="round" stroke-dasharray="${circ}" stroke-dashoffset="${circ * (1 - Math.min(100, pctVd) / 100)}"/></svg>
                                <div><div class="text-2xl font-black text-white">${metaVd ? pctVd + '%' : '—'}</div><div class="text-[11px] text-slate-400">${metaVd ? `da meta de vendas<br><b class="text-slate-200">${sel.m.vendas} de ${metaVd}</b>` : 'Meta de vendas da equipe<br>não cadastrada (Rankings → Metas por Equipe)'}</div></div>
                            </div>
                        </div>
                    </div>
                    ${resumoCorretores}
                </div>`;
            }

            // ---- Ranking de equipes (VGV) ----
            const rank = estrutura.slice().sort((a, b) => b.m.vgv - a.m.vgv || b.m.vendas - a.m.vendas);
            const ranking = `<div class="vg-card">
                <div class="flex items-center gap-2 mb-3"><i class="fa-solid fa-trophy text-amber-400"></i><span class="text-base font-black text-white">Ranking de Equipes</span><span class="text-xs text-slate-400">(VGV)</span></div>
                <div class="space-y-1.5">${rank.map((t, i) => `<button type="button" onclick="visaoSelecionarEquipe('${orgEsc(t.manager.id)}', true)" class="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left transition hover:bg-slate-800/60 ${i === 0 ? 'bg-amber-500/10 border border-amber-500/40' : 'border border-transparent'}">
                    <span class="w-7 text-sm font-black ${i === 0 ? 'text-amber-300' : 'text-slate-300'}">${i + 1}º</span><i class="fa-solid fa-people-group" style="color:${t.cor}"></i>
                    <span class="flex-1 text-[13px] font-bold text-white truncate">${orgEsc(t.equipe)}</span><span class="text-[13px] font-bold tabular-nums ${t.m.vgv ? 'text-white' : 'text-slate-500'}">${visaoBRL(t.m.vgv)}</span></button>`).join('')}</div>
            </div>`;

            // ---- Saúde, próximas ações, agenda, meta nacional ----
            const saude = pctReg >= 50 ? ['Saudável', 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'] : pctReg >= 30 ? ['Atenção', 'bg-amber-500/15 text-amber-300 border-amber-500/40'] : ['Crítico', 'bg-rose-500/15 text-rose-300 border-rose-500/40'];
            const focos = [];
            if (estrutura.some(t => !t.brokers.length)) focos.push('ativação das equipes sem integrantes');
            if (temAnt && M.tot.agendamentos < A.tot.agendamentos) focos.push('aumento de agendamentos');
            if (M.tot.agendamentos && M.tot.visitas / M.tot.agendamentos < 0.5) focos.push('conversão de agendamento em visita');
            if (pctReg < 50) focos.push('ativação do time em vendas');
            const acoes = [];
            estrutura.filter(t => !t.brokers.length).forEach(t => acoes.push(`Ativar equipe ${t.equipe} (sem integrantes)`));
            estrutura.filter(t => t.brokers.length && !t.m.vendas).forEach(t => acoes.push(`Acompanhar ${t.equipe}: nenhuma venda no mês`));
            if (temAnt && M.tot.agendamentos < A.tot.agendamentos) acoes.push(`Reforçar agendamentos: ${M.tot.agendamentos} vs ${A.tot.agendamentos} no mês anterior`);
            if (M.tot.agendamentos && M.tot.visitas / M.tot.agendamentos < 0.5) acoes.push(`Confirmar visitas: ${Math.round(M.tot.visitas / M.tot.agendamentos * 100)}% dos agendamentos viraram visita`);
            if (metaVgv && pctMeta < 100) acoes.push(`Faltam ${visaoBRL(metaVgv - M.tot.vgv)} para a meta regional`);
            let feitas = {};
            try { feitas = JSON.parse(localStorage.getItem(`${appId}-visao-acoes-${chaveMes}`) || '{}') || {}; } catch (e) {}
            const rodape = `<div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                <div class="vg-card"><div class="flex items-center justify-between gap-2 mb-3"><span class="text-[14px] font-bold text-white"><i class="fa-solid fa-heart-pulse text-sky-400 mr-2"></i>Saúde da Regional</span><span class="text-[11px] font-bold border rounded-full px-2.5 py-0.5 ${saude[1]}">${saude[0]}</span></div>
                    <p class="text-[13px] text-slate-300 leading-relaxed"><b class="text-white">${pctReg}%</b> da equipe produtiva (${produtivosReg} de ${totalPessoas} com venda no mês).${focos.length ? ` Foco em ${focos.slice(0, 2).join(' e ')}.` : ' Ritmo bom — manter.'}</p></div>
                <div class="vg-card"><div class="text-[14px] font-bold text-white mb-2"><i class="fa-regular fa-square-check text-sky-400 mr-2"></i>Próximas Ações</div>
                    ${acoes.length ? `<div class="space-y-1.5">${acoes.slice(0, 5).map((a, i) => `<label class="flex items-start gap-2 text-[12px] cursor-pointer ${feitas[a] ? 'text-slate-500 line-through' : 'text-slate-200'}"><input type="checkbox" ${feitas[a] ? 'checked' : ''} onchange="marcarVisaoAcao('${chaveMes}', ${i})" class="mt-0.5 accent-amber-500">${orgEsc(a)}</label>`).join('')}</div>` : '<p class="text-[12px] text-slate-500">Nada pendente — tudo em dia.</p>'}</div>
                ${visaoAgendaCard()}
                <div class="vg-card"><div class="text-[14px] font-bold text-white mb-2"><i class="fa-solid fa-medal text-amber-400 mr-2"></i>Meta Nacional</div>
                    <div class="vg-nacional"><i class="fa-solid fa-award text-amber-400 text-2xl"></i><div><div class="text-xl font-black text-amber-300 leading-tight">Título Nacional</div><div class="text-[12px] text-slate-300">Direcional Engenharia</div></div></div></div>
            </div>`;
            window.__visaoAcoes = acoes.slice(0, 5);

            root.innerHTML = `${topo}${regional}${kpis}${placar}${gestores}<div class="grid grid-cols-1 xl:grid-cols-[2fr_1fr] gap-3">${composicao}${ranking}</div>${rodape}`;
        }
        function visaoAlternarPlacar() {
            let min = false; try { min = localStorage.getItem(`${appId}-visao-placar-min`) === '1'; } catch (e) {}
            try { localStorage.setItem(`${appId}-visao-placar-min`, min ? '0' : '1'); } catch (e) {}
            renderVisaoGeral();
        }
        function marcarVisaoAcao(chaveMes, i) {
            const txt = (window.__visaoAcoes || [])[i]; if (!txt) return;
            const k = `${appId}-visao-acoes-${chaveMes}`;
            let feitas = {};
            try { feitas = JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) {}
            if (feitas[txt]) delete feitas[txt]; else feitas[txt] = true;
            try { localStorage.setItem(k, JSON.stringify(feitas)); } catch (e) {}
            renderVisaoGeral();
        }

        // ===== AGENDA DA REGIONAL (17/12/2026) =====
        // Cartão da Visão Geral = agendamentos de HOJE com o status de cada um; clicar abre a agenda
        // completa (dia / semana / mês) com quem veio, não veio, remarcou e quem ainda não teve retorno.
        // "Remarcou" não existe na fonte: é derivado — o mesmo cliente (2 primeiros nomes) com o mesmo
        // corretor tem outro agendamento numa data POSTERIOR e este não teve comparecimento.
        const VG_AG_ST = {
            veio: { rot: 'Compareceu', ico: 'fa-check', cls: 'vg-ag-veio' },
            naoveio: { rot: 'Não veio', ico: 'fa-xmark', cls: 'vg-ag-naoveio' },
            remarcou: { rot: 'Remarcou', ico: 'fa-rotate', cls: 'vg-ag-remarcou' },
            pendente: { rot: 'Sem retorno', ico: 'fa-circle-question', cls: 'vg-ag-pendente' },
            agendada: { rot: 'Agendada', ico: 'fa-clock', cls: 'vg-ag-agendada' }
        };
        let visaoAg = { ref: '', modo: 'dia', status: '', equipe: '', corretor: '', busca: '' };
        const vgAgDia = r => String(r.Data || '').slice(0, 10);
        const vgAgBr = iso => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '';
        const vgAgDate = iso => { const [a, m, d] = iso.split('-').map(Number); return new Date(a, m - 1, d); };
        // Liga cada agendamento ao próximo/anterior do mesmo cliente com o mesmo corretor.
        function visaoAgRemarcacoes(rows) {
            const grupos = {}, mapa = new Map();
            rows.forEach(r => {
                const nome = chaveClienteAgenda(r.Cliente); if (!nome[0] || !r.Corretor || !vgAgDia(r)) return;
                (grupos[orgPersonKey(r.Corretor) + '|' + nome[0]] = grupos[orgPersonKey(r.Corretor) + '|' + nome[0]] || []).push(r);
            });
            Object.values(grupos).forEach(g => {
                if (g.length < 2) return;
                g.sort((a, b) => vgAgDia(a).localeCompare(vgAgDia(b)));
                g.forEach((r, i) => {
                    const prox = g.slice(i + 1).find(x => vgAgDia(x) > vgAgDia(r) && mesmoClienteAgenda(x.Cliente, r.Cliente));
                    const ant = g.slice(0, i).reverse().find(x => vgAgDia(x) < vgAgDia(r) && mesmoClienteAgenda(x.Cliente, r.Cliente));
                    if (prox || ant) mapa.set(r, { para: prox ? vgAgDia(prox) : '', de: ant && !isCompareceu(ant) ? vgAgDia(ant) : '' });
                });
            });
            return mapa;
        }
        function visaoAgStatus(r, hojeIso, rem) {
            if (isCompareceu(r)) return 'veio';
            const lig = rem.get(r);
            if (lig && lig.para) return 'remarcou';
            if (isNaoCompareceu(r)) return 'naoveio';
            return vgAgDia(r) < hojeIso ? 'pendente' : 'agendada';
        }
        const vgAgChip = (k, extra = '') => `<span class="vg-ag-chip ${VG_AG_ST[k].cls}"><i class="fa-solid ${VG_AG_ST[k].ico}"></i>${VG_AG_ST[k].rot}${extra}</span>`;
        const vgAgOrdem = (a, b) => vgAgDia(a).localeCompare(vgAgDia(b)) || String(a['Horário'] || '99').localeCompare(String(b['Horário'] || '99')) || String(a.Corretor || '').localeCompare(String(b.Corretor || ''));

        // Cartão do rodapé da Visão Geral.
        function visaoAgendaCard() {
            const todos = visaoAgFonte();
            const hojeIso = visaoIso(new Date()), rem = visaoAgRemarcacoes(todos);
            const hoje = todos.filter(r => vgAgDia(r) === hojeIso).sort(vgAgOrdem);
            const cont = {}; hoje.forEach(r => { const k = visaoAgStatus(r, hojeIso, rem); cont[k] = (cont[k] || 0) + 1; });
            const resumo = hoje.length ? `<div class="flex flex-wrap gap-1 mb-2">${['veio', 'naoveio', 'remarcou', 'agendada'].filter(k => cont[k]).map(k => `<span class="vg-ag-mini ${VG_AG_ST[k].cls}">${cont[k]} ${VG_AG_ST[k].rot.toLowerCase()}</span>`).join('')}</div>` : '';
            const lista = hoje.length
                ? `<div class="space-y-1.5">${hoje.slice(0, 6).map(r => `<div class="flex items-start gap-2 text-[11px]">${r['Horário'] ? `<span class="shrink-0 rounded bg-slate-800 border border-slate-700 px-1.5 py-0.5 font-bold text-slate-200 tabular-nums">${orgEsc(r['Horário'])}</span>` : ''}<span class="text-slate-300 min-w-0 flex-1"><b class="text-slate-100">${orgEsc(r.Cliente || 'Cliente')}</b> · ${orgEsc(r.Corretor || '')}${r.Empreendimento ? ` <span class="text-slate-500">· ${orgEsc(r.Empreendimento)}</span>` : ''}</span>${vgAgChip(visaoAgStatus(r, hojeIso, rem))}</div>`).join('')}</div>${hoje.length > 6 ? `<div class="text-[11px] text-slate-500 mt-1.5">+ ${hoje.length - 6} agendamento(s) hoje</div>` : ''}`
                : '<p class="text-[12px] text-slate-500">Nenhum agendamento para hoje.</p>';
            return `<div class="vg-card vg-ag-card" role="button" tabindex="0" onclick="visaoAbrirAgenda()" onkeydown="if(event.key==='Enter')visaoAbrirAgenda()" title="Abrir a agenda completa">
                <div class="flex items-center justify-between gap-2 mb-2"><span class="text-[14px] font-bold text-white"><i class="fa-regular fa-calendar text-sky-400 mr-2"></i>Agenda da Regional</span><span class="text-[11px] font-bold text-slate-400">Hoje · ${hoje.length}</span></div>
                ${resumo}${lista}
                <div class="mt-2.5 text-[11px] font-bold text-sky-400">Ver agenda completa <i class="fa-solid fa-arrow-right ml-1"></i></div></div>`;
        }

        // ---- Modal da agenda completa ----
        function visaoAgJanela() {
            const ref = vgAgDate(visaoAg.ref);
            if (visaoAg.modo === 'dia') return { ini: visaoAg.ref, fim: visaoAg.ref, rot: ref.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' }) };
            if (visaoAg.modo === 'semana') {
                const ini = new Date(ref); ini.setDate(ref.getDate() - ((ref.getDay() + 6) % 7));
                const fim = new Date(ini); fim.setDate(ini.getDate() + 6);
                return { ini: visaoIso(ini), fim: visaoIso(fim), rot: `Semana de ${vgAgBr(visaoIso(ini))} a ${vgAgBr(visaoIso(fim))}` };
            }
            const ini = new Date(ref.getFullYear(), ref.getMonth(), 1), fim = new Date(ref.getFullYear(), ref.getMonth() + 1, 0);
            return { ini: visaoIso(ini), fim: visaoIso(fim), rot: `${getMesName(ref.getMonth() + 1)} de ${ref.getFullYear()}` };
        }
        // Modo calendário: grade do mês (seg→dom); cada dia mostra o total e quantos vieram, não
        // vieram, remarcaram etc. (respeita os filtros). Clicar no dia abre a lista daquele dia.
        function visaoAgCalendario(jan, vis, hojeIso) {
            const porDia = {}; vis.forEach(x => { const d = vgAgDia(x.r); (porDia[d] = porDia[d] || { tot: 0 }); porDia[d].tot++; porDia[d][x.k] = (porDia[d][x.k] || 0) + 1; });
            const ini = vgAgDate(jan.ini), fim = vgAgDate(jan.fim);
            const cel = [];
            for (let i = 0; i < (ini.getDay() + 6) % 7; i++) cel.push('<div class="vg-cal-dia vg-cal-vazio"></div>');
            for (let d = new Date(ini); d <= fim; d.setDate(d.getDate() + 1)) {
                const iso = visaoIso(d), c = porDia[iso], dom = d.getDay() === 0;
                const linhas = c ? ['veio', 'naoveio', 'remarcou', 'pendente', 'agendada'].filter(k => c[k]).map(k => `<span class="vg-cal-st ${VG_AG_ST[k].cls}" title="${VG_AG_ST[k].rot}"><i class="fa-solid ${VG_AG_ST[k].ico}"></i>${c[k]}</span>`).join('') : '';
                cel.push(`<button type="button" class="vg-cal-dia ${iso === hojeIso ? 'vg-cal-hoje' : ''} ${dom ? 'vg-cal-dom' : ''} ${c ? '' : 'vg-cal-livre'}" onclick="visaoAg.ref='${iso}';visaoAgModo('dia')" title="${vgAgBr(iso)}: ${c ? c.tot + ' agendamento(s)' : 'sem agendamentos'}">
                    <span class="flex items-center justify-between w-full"><span class="vg-cal-num">${d.getDate()}</span>${c ? `<b class="vg-cal-tot">${c.tot}</b>` : ''}</span>
                    <span class="vg-cal-sts">${linhas}</span></button>`);
            }
            while (cel.length % 7) cel.push('<div class="vg-cal-dia vg-cal-vazio"></div>');
            return `<div class="vg-cal-grade">${['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map(w => `<div class="vg-cal-sem">${w}</div>`).join('')}${cel.join('')}</div>
                <div class="flex flex-wrap gap-1.5 mt-3 text-[10px] text-slate-400">${Object.keys(VG_AG_ST).map(k => `<span class="vg-cal-st ${VG_AG_ST[k].cls}"><i class="fa-solid ${VG_AG_ST[k].ico}"></i>${VG_AG_ST[k].rot}</span>`).join('')}<span class="ml-auto">Clique num dia para ver a lista</span></div>`;
        }
        // Controles da agenda: usados no modal (Visão Geral) e embutidos na aba Calendário → "Agenda"
        // (18/12/2026, no lugar da antiga "Previsão de atendimentos"). Os elementos são achados por
        // data-vgag dentro do "host" atual — modal aberto tem prioridade sobre o embutido.
        function visaoAgControlesHtml() {
            return `<div class="flex flex-wrap items-center gap-2">
                            <div class="vg-ag-seg">${['dia', 'semana', 'mes', 'cal'].map(m => `<button type="button" data-vg-modo="${m}" onclick="visaoAgModo('${m}')">${{ dia: 'Dia', semana: 'Semana', mes: 'Mês', cal: '<i class="fa-regular fa-calendar-days mr-1"></i>Calendário' }[m]}</button>`).join('')}</div>
                            <div class="flex items-center gap-1"><button type="button" class="vg-ag-nav" onclick="visaoAgNavegar(-1)" aria-label="Anterior"><i class="fa-solid fa-chevron-left"></i></button><button type="button" class="vg-ag-nav px-2.5 text-[11px] font-bold" onclick="visaoAgHoje()">Hoje</button><button type="button" class="vg-ag-nav" onclick="visaoAgNavegar(1)" aria-label="Próximo"><i class="fa-solid fa-chevron-right"></i></button></div>
                            <input type="date" data-vgag="data" class="vg-ag-input" onchange="if(this.value){visaoAg.ref=this.value;visaoAgRender();}">
                            <div data-vgag="rotulo" class="text-[13px] font-bold text-slate-200 capitalize"></div>
                        </div>
                        <div class="flex flex-wrap items-center gap-2 mt-2.5">
                            <select data-vgag="equipe" class="vg-ag-input" onchange="visaoAg.equipe=this.value;visaoAg.corretor='';visaoAgRender()"></select>
                            <select data-vgag="corretor" class="vg-ag-input" onchange="visaoAg.corretor=this.value;visaoAgRender()"></select>
                            <input type="search" data-vgag="busca" class="vg-ag-input flex-1 min-w-[160px]" placeholder="Buscar cliente, empreendimento…" oninput="visaoAg.busca=this.value;visaoAgRender()">
                        </div>`;
        }
        function visaoAgHost() { return document.getElementById('visaoAgendaModal') || document.getElementById('calendarAgendaHost'); }
        const visaoAgFonte = () => (typeof agendaDataset !== 'undefined' ? agendaDataset : []).filter(r => typeof linkGerentePermite !== 'function' || linkGerentePermite(r.Corretor));
        function visaoAbrirAgenda() {
            visaoAg = { ref: visaoIso(new Date()), modo: 'dia', status: '', equipe: '', corretor: '', busca: '' };
            fecharVisaoAgenda();
            document.body.insertAdjacentHTML('beforeend', `<div id="visaoAgendaModal" class="fixed inset-0 z-[49] bg-slate-950/75 backdrop-blur-sm flex items-start sm:items-center justify-center p-2 sm:p-4" onclick="if (event.target === this) fecharVisaoAgenda()">
                <div class="w-full max-w-5xl bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl flex flex-col max-h-[calc(100vh-1rem)] sm:max-h-[calc(100vh-2rem)]">
                    <div class="p-4 pb-3 border-b border-slate-800">
                        <div class="flex items-center justify-between gap-2 mb-3"><div class="text-base font-black text-white"><i class="fa-regular fa-calendar text-sky-400 mr-2"></i>Agenda da Regional</div><button onclick="fecharVisaoAgenda()" class="text-slate-400 hover:text-white h-8 w-8" aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button></div>
                        ${visaoAgControlesHtml()}
                    </div>
                    <div data-vgag="kpis" class="px-4 pt-3"></div>
                    <div data-vgag="lista" class="px-4 pb-4 pt-2 overflow-y-auto flex-1"></div>
                </div></div>`);
            visaoAgRender();
        }
        // Aba Calendário → Agenda: monta uma vez e depois só re-renderiza (mantém filtros e foco).
        function montarAgendaCalendario() {
            const painel = document.getElementById('calendarForecastPanel'); if (!painel) return;
            if (!document.getElementById('calendarAgendaHost')) {
                visaoAg = { ref: visaoIso(new Date()), modo: 'cal', status: '', equipe: '', corretor: '', busca: '' };
                painel.innerHTML = `<div id="calendarAgendaHost" class="bg-slate-900/40 rounded-2xl border border-slate-800">
                    <div class="p-4 pb-3 border-b border-slate-800">${visaoAgControlesHtml()}</div>
                    <div data-vgag="kpis" class="px-4 pt-3"></div>
                    <div data-vgag="lista" class="px-4 pb-4 pt-2"></div></div>`;
            }
            if (!document.getElementById('visaoAgendaModal')) visaoAgRender();
        }
        function fecharVisaoAgenda() { const m = document.getElementById('visaoAgendaModal'); if (m) { m.remove(); if (document.getElementById('calendarAgendaHost')) montarAgendaCalendario(); } }
        function visaoAgModo(m) { visaoAg.modo = m; visaoAgRender(); }
        function visaoAgHoje() { visaoAg.ref = visaoIso(new Date()); visaoAgRender(); }
        function visaoAgNavegar(dir) {
            const d = vgAgDate(visaoAg.ref);
            if (visaoAg.modo === 'dia') d.setDate(d.getDate() + dir);
            else if (visaoAg.modo === 'semana') d.setDate(d.getDate() + 7 * dir);
            else { d.setDate(1); d.setMonth(d.getMonth() + dir); }
            visaoAg.ref = visaoIso(d); visaoAgRender();
        }
        function visaoAgFiltrarStatus(k) { visaoAg.status = visaoAg.status === k ? '' : k; visaoAgRender(); }
        function visaoAgConferir(chaveEnc, st) {
            if (!marcarConfereAgenda(decodeURIComponent(chaveEnc), st)) return;
            visaoAgRender();
            showToast(st ? (st === 'compareceu' ? 'Marcado: compareceu.' : 'Marcado: não compareceu.') : 'Confere desfeito — voltou pro status da planilha/Salesforce.');
        }
        function visaoAgRender() {
            const modal = visaoAgHost(); if (!modal) return;
            const ag = k => modal.querySelector(`[data-vgag="${k}"]`);
            const todos = visaoAgFonte();
            const hojeIso = visaoIso(new Date()), rem = visaoAgRemarcacoes(todos), jan = visaoAgJanela();
            const eqDe = n => (n && getRankingTeamForBroker(n)) || 'Sem equipe';
            const naJanela = todos.filter(r => { const d = vgAgDia(r); return d && d >= jan.ini && d <= jan.fim; });
            // Filtros de equipe/corretor (opções vêm do período, pra não listar quem não tem nada).
            const equipes = [...new Set(naJanela.map(r => eqDe(r.Corretor)))].sort();
            if (visaoAg.equipe && !equipes.includes(visaoAg.equipe)) equipes.push(visaoAg.equipe);
            const doEq = naJanela.filter(r => !visaoAg.equipe || eqDe(r.Corretor) === visaoAg.equipe);
            const corretores = [...new Set(doEq.map(r => r.Corretor).filter(Boolean))].sort((a, b) => a.localeCompare(b));
            if (visaoAg.corretor && !corretores.includes(visaoAg.corretor)) corretores.push(visaoAg.corretor);
            const selEq = ag('equipe'), selCo = ag('corretor');
            selEq.innerHTML = `<option value="">Todas as equipes</option>${equipes.map(e => `<option value="${orgEsc(e)}" ${e === visaoAg.equipe ? 'selected' : ''}>${orgEsc(e)}</option>`).join('')}`;
            selCo.innerHTML = `<option value="">Todos os corretores</option>${corretores.map(c => `<option value="${orgEsc(c)}" ${c === visaoAg.corretor ? 'selected' : ''}>${orgEsc(c)}</option>`).join('')}`;
            ag('data').value = visaoAg.ref;
            ag('rotulo').textContent = jan.rot;
            modal.querySelectorAll('[data-vg-modo]').forEach(b => b.classList.toggle('vg-ag-seg-sel', b.dataset.vgModo === visaoAg.modo));
            const q = stripDiacritics(visaoAg.busca || '').toLowerCase().trim();
            const base = doEq.filter(r => (!visaoAg.corretor || r.Corretor === visaoAg.corretor)
                && (!q || stripDiacritics([r.Cliente, r.Corretor, r.Empreendimento, r.Local].join(' ')).toLowerCase().includes(q)));
            const comSt = base.map(r => ({ r, k: visaoAgStatus(r, hojeIso, rem) }));
            const cont = { veio: 0, naoveio: 0, remarcou: 0, pendente: 0, agendada: 0 }; comSt.forEach(x => cont[x.k]++);
            const decididos = cont.veio + cont.naoveio + cont.remarcou;
            const taxa = decididos ? Math.round(cont.veio / decididos * 100) : null;
            ag('kpis').innerHTML = `<div class="grid grid-cols-3 sm:grid-cols-7 gap-1.5">
                <button type="button" class="vg-ag-kpi ${!visaoAg.status ? 'vg-ag-kpi-sel' : ''}" onclick="visaoAgFiltrarStatus('')"><span>Total</span><b>${comSt.length}</b></button>
                ${Object.keys(VG_AG_ST).map(k => `<button type="button" class="vg-ag-kpi ${VG_AG_ST[k].cls} ${visaoAg.status === k ? 'vg-ag-kpi-sel' : ''}" onclick="visaoAgFiltrarStatus('${k}')" title="Filtrar: ${VG_AG_ST[k].rot}"><span><i class="fa-solid ${VG_AG_ST[k].ico} mr-1"></i>${VG_AG_ST[k].rot}</span><b>${cont[k]}</b></button>`).join('')}
                <div class="vg-ag-kpi" title="Compareceram ÷ (compareceram + não vieram + remarcaram)"><span>Comparecimento</span><b>${taxa === null ? '—' : taxa + '%'}</b></div></div>`;
            const vis = comSt.filter(x => !visaoAg.status || x.k === visaoAg.status).sort((a, b) => vgAgOrdem(a.r, b.r));
            if (!vis.length && visaoAg.modo !== 'cal') { ag('lista').innerHTML = `<p class="text-[13px] text-slate-500 py-8 text-center">Nenhum agendamento ${visaoAg.status ? `"${VG_AG_ST[visaoAg.status].rot.toLowerCase()}" ` : ''}neste período.</p>`; return; }
            const pode = typeof isDiretor !== 'undefined' && isDiretor;
            const btn = (chave, st, rot, cls) => `<button type="button" class="vg-ag-btn ${cls}" onclick="visaoAgConferir('${encodeURIComponent(chave)}','${st}')">${rot}</button>`;
            const linha = ({ r, k }) => {
                const lig = rem.get(r) || {};
                const extra = k === 'remarcou' && lig.para ? ` p/ ${vgAgBr(lig.para)}` : '';
                const chave = r._chaveConfere;
                let acoes = '';
                if (pode && chave) {
                    if (r._confereManual) acoes = `<span class="text-[10px] text-amber-300/80"><i class="fa-solid fa-pen mr-1"></i>Conferido no BI</span>${btn(chave, '', 'Desfazer', 'vg-ag-btn-neutro')}`;
                    else if (k !== 'veio' && vgAgDia(r) <= hojeIso) acoes = `${btn(chave, 'compareceu', '<i class="fa-solid fa-check mr-1"></i>Veio', 'vg-ag-btn-veio')}${!isNaoCompareceu(r) ? btn(chave, 'nao_compareceu', '<i class="fa-solid fa-xmark mr-1"></i>Não veio', 'vg-ag-btn-nao') : ''}`;
                }
                return `<div class="vg-ag-linha">
                    <div class="vg-ag-hora">${orgEsc(r['Horário'] || '—')}</div>
                    <div class="min-w-0 flex-1">
                        <div class="text-[13px] font-bold text-white truncate">${orgEsc(r.Cliente || 'Cliente')}</div>
                        <div class="text-[11px] text-slate-400"><span class="text-slate-200">${orgEsc(r.Corretor || '—')}</span> · ${orgEsc(eqDe(r.Corretor))}${r.Empreendimento ? ` · ${orgEsc(r.Empreendimento)}` : ''}${r.Local && r.Local !== r.Empreendimento ? ` <span class="text-slate-500">· ${orgEsc(r.Local)}</span>` : ''}</div>
                        ${lig.de ? `<div class="text-[10px] text-violet-300/80 mt-0.5"><i class="fa-solid fa-rotate mr-1"></i>Remarcação de ${vgAgBr(lig.de)}</div>` : ''}
                        ${r['Observações'] ? `<div class="text-[10px] text-slate-500 mt-0.5 line-clamp-2">${orgEsc(r['Observações'])}</div>` : ''}
                    </div>
                    <div class="flex flex-col items-end gap-1 shrink-0">${vgAgChip(k, extra)}${acoes ? `<div class="flex items-center gap-1 flex-wrap justify-end">${acoes}</div>` : ''}</div>
                </div>`;
            };
            const porDia = {}; vis.forEach(x => (porDia[vgAgDia(x.r)] = porDia[vgAgDia(x.r)] || []).push(x));
            if (visaoAg.modo === 'cal') { ag('lista').innerHTML = visaoAgCalendario(jan, vis, hojeIso); return; }
            ag('lista').classList.toggle('vg-ag-semhora', !vis.some(x => x.r['Horário']));
            ag('lista').innerHTML = Object.keys(porDia).sort().map(d => {
                const dt = vgAgDate(d), xs = porDia[d];
                const c = k => xs.filter(x => x.k === k).length;
                return `<div class="mb-3"><div class="vg-ag-dia ${d === hojeIso ? 'vg-ag-dia-hoje' : ''}"><span class="capitalize">${dt.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })}${d === hojeIso ? ' · hoje' : ''}</span><span class="text-slate-500 font-semibold normal-case">${xs.length} agend.${c('veio') ? ` · ${c('veio')} vieram` : ''}${c('naoveio') ? ` · ${c('naoveio')} não vieram` : ''}${c('remarcou') ? ` · ${c('remarcou')} remarcaram` : ''}</span></div>${xs.map(linha).join('')}</div>`;
            }).join('');
        }
        document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.getElementById('visaoAgendaModal')) fecharVisaoAgenda(); });
