        // ===== LINK DO GERENTE (18/12/2026) =====
        // O diretor gera um link por gerente (?g=<código>). Quem abre esse link vê o BI só com a
        // equipe daquele gerente: Painel, Calendário/Agenda, Rankings, Corretor, Tela e um
        // organograma só da equipe. Visão Geral e Plantões (regionais) somem.
        // Os códigos ficam em config/links-gerentes = { tokens: { codigo: managerId } } — gerar um
        // novo código desativa o anterior. ATENÇÃO: é um recorte de VISUALIZAÇÃO, não segurança:
        // o site é estático e as planilhas são públicas (ver memória firebase-audazbi).
        let linkGerente = null; // { token, managerId, estado: 'carregando' | 'ok' | 'invalido' }
        let linkGerenteUnsub = null;
        const docLinksGerentes = () => fbDb.collection('config').doc('links-gerentes');

        function linkGerenteManager() {
            if (!linkGerente || !linkGerente.managerId) return null;
            return (organograma || []).find(n => n.id === linkGerente.managerId && n.role === 'Gerente') || null;
        }
        function linkGerenteEquipe() {
            const m = linkGerenteManager();
            return m ? canonicalRankingTeamName(m.equipe || m.name) : '';
        }
        // true = a pessoa entra no recorte (sem link de gerente, todo mundo entra).
        function linkGerentePermite(nome) {
            if (!linkGerente) return true;
            const m = linkGerenteManager();
            if (!m || linkGerente.estado !== 'ok' || !nome) return false;
            if (orgPersonKey(nome) === orgPersonKey(m.name)) return true;
            return getRankingTeamForBroker(nome) === linkGerenteEquipe();
        }
        // Chamado no início do applyFilters: corta as bases para a equipe do link. Só troca o array
        // quando há algo a tirar (mantém a identidade e os caches de quem compara por referência).
        function aplicarEscopoGerente() {
            if (!linkGerente || linkGerente.estado !== 'ok' || !linkGerenteManager()) return;
            const ok = r => r && linkGerentePermite(r.Corretor);
            if ((dataset || []).some(r => !ok(r))) dataset = dataset.filter(ok);
            if ((prospeccaoDataset || []).some(r => !ok(r))) prospeccaoDataset = prospeccaoDataset.filter(ok);
            if ((agendaDataset || []).some(r => !ok(r))) agendaDataset = agendaDataset.filter(ok);
        }

        function linkGerenteOverlay(html) {
            let o = document.getElementById('linkGerenteOverlay');
            if (!html) { if (o) o.remove(); return; }
            if (!o) { document.body.insertAdjacentHTML('beforeend', '<div id="linkGerenteOverlay" class="fixed inset-0 z-[60] bg-slate-950 flex items-center justify-center p-6 text-center"></div>'); o = document.getElementById('linkGerenteOverlay'); }
            o.innerHTML = `<div class="max-w-sm">${html}</div>`;
        }
        function linkGerenteBanner() {
            const m = linkGerenteManager(); if (!m) return;
            let b = document.getElementById('linkGerenteBanner');
            const html = `<i class="fa-solid fa-people-group text-sky-400"></i><span>Painel da equipe <b class="text-white">${orgEsc(m.equipe || m.name)}</b> · Gerente ${orgEsc(m.name)}</span>`;
            if (!b) {
                const alvo = document.getElementById('filtersBar') || document.getElementById('dashboardView');
                if (!alvo) return;
                alvo.insertAdjacentHTML('beforebegin', `<div id="linkGerenteBanner" class="lg-banner">${html}</div>`);
            } else b.innerHTML = html;
        }
        function linkGerenteAtualizar(tokens) {
            const id = tokens && tokens[linkGerente.token];
            const antes = linkGerente.estado;
            linkGerente.managerId = id || null;
            linkGerente.estado = id && linkGerenteManager() ? 'ok' : 'invalido';
            if (linkGerente.estado === 'invalido') {
                linkGerenteOverlay('<i class="fa-solid fa-link-slash text-4xl text-slate-500 mb-4"></i><div class="text-lg font-black text-white">Link inválido ou desativado</div><p class="text-sm text-slate-400 mt-2">Peça um novo link ao diretor da regional.</p>');
                return;
            }
            linkGerenteOverlay(null);
            linkGerenteBanner();
            if (typeof invalidarEquipeCorretor === 'function') invalidarEquipeCorretor();
            if (antes !== 'ok') {
                // Primeira vez: recarrega as bases cheias (podem ter sido carregadas antes do recorte).
                if (typeof rebuildAgendaDataset === 'function') rebuildAgendaDataset();
                if (typeof applyFilters === 'function') applyFilters();
                switchView('organograma');
            } else if (typeof applyFilters === 'function') applyFilters();
        }
        // Chamado no bootApp (Firebase e configurações já carregados). Devolve true se está em modo gerente.
        function iniciarLinkGerente() {
            let token = '';
            try { token = (new URLSearchParams(location.search).get('g') || '').trim(); } catch (e) {}
            if (!token) return false;
            linkGerente = { token, managerId: null, estado: 'carregando' };
            document.body.classList.add('modo-gerente');
            linkGerenteOverlay('<i class="fa-solid fa-spinner fa-spin text-3xl text-sky-400 mb-4"></i><div class="text-base font-bold text-white">Abrindo o painel da equipe…</div>');
            if (!fbDb) { linkGerenteAtualizar({}); return true; }
            linkGerenteUnsub = docLinksGerentes().onSnapshot(snap => {
                if (snap.metadata && snap.metadata.fromCache && !snap.exists) return;
                linkGerenteAtualizar((snap.exists && snap.data() && snap.data().tokens) || {});
            }, err => { console.warn('Link do gerente:', err); linkGerenteAtualizar({}); });
            return true;
        }

        // ---- Diretor: gerar / copiar / desativar os links ----
        let linksGerentesTokens = {};
        const linkGerenteUrl = token => `${location.origin}${location.pathname}?g=${encodeURIComponent(token)}`;
        function novoTokenGerente() {
            const b = new Uint8Array(12); crypto.getRandomValues(b);
            return Array.from(b, x => x.toString(36).padStart(2, '0')).join('').slice(0, 16);
        }
        function fecharLinksGerentes() { const m = document.getElementById('linksGerentesModal'); if (m) m.remove(); }
        async function abrirLinksGerentes() {
            if (!isDiretor) { showToast('Entre como diretor para gerar os links.', true); return; }
            fecharLinksGerentes();
            document.body.insertAdjacentHTML('beforeend', `<div id="linksGerentesModal" class="fixed inset-0 z-[49] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3" onclick="if (event.target === this) fecharLinksGerentes()">
                <div class="w-full max-w-2xl bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl p-5 max-h-[calc(100vh-1.5rem)] overflow-y-auto">
                    <div class="flex items-center justify-between gap-2 mb-1"><div class="text-base font-black text-white"><i class="fa-solid fa-link text-sky-400 mr-2"></i>Links dos gerentes</div><button onclick="fecharLinksGerentes()" class="text-slate-400 hover:text-white h-8 w-8" aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button></div>
                    <p class="text-[12px] text-slate-400 mb-4">Cada gerente abre o BI só com a equipe dele (painel, agenda, rankings e organograma). "Novo link" desativa o anterior na hora.</p>
                    <div id="linksGerentesLista" class="space-y-2"><p class="text-sm text-slate-500">Carregando…</p></div>
                    <p class="text-[11px] text-amber-300/80 mt-4"><i class="fa-solid fa-triangle-exclamation mr-1"></i>O link recorta o que aparece na tela, mas não é uma senha: quem tiver o link entra sem login, e as planilhas continuam públicas como hoje.</p>
                </div></div>`);
            try { const snap = fbDb ? await docLinksGerentes().get() : null; linksGerentesTokens = (snap && snap.exists && snap.data().tokens) || {}; }
            catch (e) { console.warn(e); linksGerentesTokens = {}; }
            renderLinksGerentes();
        }
        function renderLinksGerentes() {
            const lista = document.getElementById('linksGerentesLista'); if (!lista) return;
            const gerentes = (organograma || []).filter(n => n.role === 'Gerente' && n.parentId === 'regional' && !orgPessoaInativa(n.name));
            const tokenDe = id => Object.keys(linksGerentesTokens).find(t => linksGerentesTokens[t] === id) || '';
            if (!gerentes.length) { lista.innerHTML = '<p class="text-sm text-slate-500">Nenhum gerente no organograma.</p>'; return; }
            lista.innerHTML = gerentes.map(g => {
                const t = tokenDe(g.id), id = orgEsc(g.id);
                return `<div class="lg-linha">
                    <div class="flex items-center gap-2.5 min-w-0">${corretorAvatarInner(g.name, 'h-9 w-9', 'text-[10px]')}<div class="min-w-0"><div class="text-[13px] font-bold text-white truncate">${orgEsc(g.name)}</div><div class="text-[11px] text-slate-400">Equipe ${orgEsc(g.equipe || g.name)}</div></div></div>
                    ${t ? `<input readonly class="lg-url" value="${orgEsc(linkGerenteUrl(t))}" onclick="this.select()">` : '<span class="text-[11px] text-slate-500">Sem link ainda</span>'}
                    <div class="flex flex-wrap gap-1.5 justify-end">${t
                        ? `<button class="lg-btn lg-btn-pri" onclick="copiarLinkGerente('${id}')"><i class="fa-regular fa-copy mr-1"></i>Copiar</button><a class="lg-btn" href="${orgEsc(linkGerenteUrl(t))}" target="_blank" rel="noopener"><i class="fa-solid fa-arrow-up-right-from-square mr-1"></i>Abrir</a><button class="lg-btn" onclick="gerarLinkGerente('${id}')" title="Cria um link novo e desativa o atual"><i class="fa-solid fa-rotate mr-1"></i>Novo link</button><button class="lg-btn lg-btn-perigo" onclick="desativarLinkGerente('${id}')"><i class="fa-solid fa-ban mr-1"></i>Desativar</button>`
                        : `<button class="lg-btn lg-btn-pri" onclick="gerarLinkGerente('${id}')"><i class="fa-solid fa-link mr-1"></i>Gerar link</button>`}</div>
                </div>`;
            }).join('');
        }
        async function salvarLinksGerentes() {
            if (!fbDb || !isDiretor) { showToast('Sem conexão com o banco — o link não foi salvo.', true); return false; }
            try { await docLinksGerentes().set({ tokens: linksGerentesTokens, _updatedAt: Date.now() }); return true; }
            catch (e) { console.warn(e); showToast('Não foi possível salvar o link no banco.', true); return false; }
        }
        async function gerarLinkGerente(managerId) {
            const antes = Object.assign({}, linksGerentesTokens);
            Object.keys(linksGerentesTokens).forEach(t => { if (linksGerentesTokens[t] === managerId) delete linksGerentesTokens[t]; });
            const t = novoTokenGerente();
            linksGerentesTokens[t] = managerId;
            if (!(await salvarLinksGerentes())) { linksGerentesTokens = antes; return; }
            renderLinksGerentes();
            copiarLinkGerente(managerId);
        }
        async function desativarLinkGerente(managerId) {
            const g = (organograma || []).find(n => n.id === managerId);
            if (!confirm(`Desativar o link de ${g ? g.name : 'este gerente'}? Quem tiver o link atual deixa de ver o painel.`)) return;
            const antes = Object.assign({}, linksGerentesTokens);
            Object.keys(linksGerentesTokens).forEach(t => { if (linksGerentesTokens[t] === managerId) delete linksGerentesTokens[t]; });
            if (!(await salvarLinksGerentes())) { linksGerentesTokens = antes; return; }
            renderLinksGerentes();
            showToast('Link desativado.');
        }
        function copiarLinkGerente(managerId) {
            const t = Object.keys(linksGerentesTokens).find(k => linksGerentesTokens[k] === managerId); if (!t) return;
            const url = linkGerenteUrl(t);
            const ok = () => showToast('Link copiado — é só colar no WhatsApp do gerente.');
            if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(ok, () => showToast(url));
            else showToast(url);
        }
        document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.getElementById('linksGerentesModal')) fecharLinksGerentes(); });
