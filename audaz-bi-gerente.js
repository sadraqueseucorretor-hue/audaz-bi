        // ===== LINK DO GERENTE (18/12/2026) =====
        // O diretor gera um link por gerente (?g=<código>). Quem abre esse link vê o BI só com a
        // equipe daquele gerente: abre na aba Equipe (organograma da equipe, raio-x, clientes),
        // Painel, Calendário/Agenda, Rankings, Corretor e Tela. Visão Geral e Plantões somem.
        //
        // Cada link é um "cofre" em linksGerentes/{código} = { managerId, contatos, contatosSig,
        // metasPendentes, _updatedAt }:
        //  · contatos = telefone/e-mail SÓ dos leads da equipe (o BI do diretor logado mantém
        //    atualizado). O código do link é a chave: a regra deixa LER um cofre pelo código, mas
        //    não LISTAR os cofres — sem o link, não se chega aos contatos.
        //  · metasPendentes = metas que o gerente alterou nos corretores dele. O BI do diretor
        //    logado aplica em metasPorCorretor (config/settings) e esvazia a fila.
        // Decisão do usuário (18/12/2026): link sem senha, com contatos. Avisado de que quem tiver
        // o link vê os contatos da equipe, e que as planilhas seguem públicas.
        // Legado: config/links-gerentes = { tokens } (1ª versão, legível por qualquer um) — só é
        // usado pra abrir links antigos e é migrado/apagado quando o diretor abre "Links dos gerentes".
        let linkGerente = null; // { token, managerId, estado: 'carregando' | 'ok' | 'invalido' }
        let linkGerenteUnsub = null;
        const colCofres = () => fbDb.collection('linksGerentes');
        const docLinksLegado = () => fbDb.collection('config').doc('links-gerentes');
        const REGRA_COFRES = `match /linksGerentes/{codigo} {
  allow get: if true;
  allow list, create, delete: if request.auth != null;
  allow update: if request.auth != null
    || request.resource.data.diff(resource.data).affectedKeys().hasOnly(['metasPendentes', '_metasEm']);
}`;

        function linkGerenteManager() {
            if (!linkGerente || !linkGerente.managerId) return null;
            return (organograma || []).find(n => n.id === linkGerente.managerId && n.role === 'Gerente') || null;
        }
        function linkGerenteEquipe() {
            const m = linkGerenteManager();
            return m ? canonicalRankingTeamName(m.equipe || m.name) : '';
        }
        // Pessoa está na equipe deste gerente? (ele mesmo ou quem cai na equipe dele)
        function pessoaNaEquipeDe(nome, manager) {
            if (!manager || !nome) return false;
            if (orgPersonKey(nome) === orgPersonKey(manager.name)) return true;
            return getRankingTeamForBroker(nome) === canonicalRankingTeamName(manager.equipe || manager.name);
        }
        // true = a pessoa entra no recorte (sem link de gerente, todo mundo entra).
        function linkGerentePermite(nome) {
            if (!linkGerente) return true;
            if (linkGerente.estado !== 'ok') return false;
            return pessoaNaEquipeDe(nome, linkGerenteManager());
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
            const html = `<i class="fa-solid fa-people-group text-sky-400"></i><span class="flex-1">Painel da equipe <b class="text-white">${orgEsc(m.equipe || m.name)}</b> · Gerente ${orgEsc(m.name)}</span><button type="button" class="lg-btn" onclick="abrirMetasEquipeGerente()"><i class="fa-solid fa-bullseye mr-1 text-amber-400"></i>Metas dos corretores</button>`;
            if (!b) {
                const alvo = document.getElementById('filtersBar') || document.getElementById('dashboardView');
                if (!alvo) return;
                alvo.insertAdjacentHTML('beforebegin', `<div id="linkGerenteBanner" class="lg-banner">${html}</div>`);
            } else b.innerHTML = html;
        }
        function linkGerenteAtualizar(managerId) {
            const antes = linkGerente.estado;
            linkGerente.managerId = managerId || null;
            linkGerente.estado = managerId && linkGerenteManager() ? 'ok' : 'invalido';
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
        // Conteúdo do cofre no BI do gerente: contatos da equipe (só em memória) + metas que ele
        // alterou e o diretor ainda não aplicou (sobrepostas às metas oficiais).
        let metasPendentesGerente = {};
        function aplicarCofreNoGerente(data) {
            if (data.contatos && typeof data.contatos === 'object') contatosProspeccao = Object.assign({}, contatosProspeccao, data.contatos);
            metasPendentesGerente = (data.metasPendentes && typeof data.metasPendentes === 'object') ? data.metasPendentes : {};
            Object.entries(metasPendentesGerente).forEach(([nome, campos]) => {
                metasPorCorretor[nome] = Object.assign({}, metasPorCorretor[nome] || {}, campos || {});
            });
        }
        // As configurações da nuvem sobrescrevem metasPorCorretor: devolve por cima o que o gerente
        // alterou e o diretor ainda não aplicou.
        function reaplicarMetasPendentesGerente() {
            if (!linkGerente) return;
            Object.entries(metasPendentesGerente).forEach(([nome, campos]) => { metasPorCorretor[nome] = Object.assign({}, metasPorCorretor[nome] || {}, campos || {}); });
        }
        // Chamado no bootApp (Firebase e configurações já carregados). Devolve true se está em modo gerente.
        function iniciarLinkGerente() {
            let token = '';
            try { token = (new URLSearchParams(location.search).get('g') || '').trim(); } catch (e) {}
            if (!token) return false;
            linkGerente = { token, managerId: null, estado: 'carregando' };
            document.body.classList.add('modo-gerente');
            linkGerenteOverlay('<i class="fa-solid fa-spinner fa-spin text-3xl text-sky-400 mb-4"></i><div class="text-base font-bold text-white">Abrindo o painel da equipe…</div>');
            if (!fbDb) { linkGerenteAtualizar(null); return true; }
            const legado = () => {
                if (linkGerenteUnsub) linkGerenteUnsub();
                linkGerenteUnsub = docLinksLegado().onSnapshot(snap => {
                    if (snap.metadata && snap.metadata.fromCache && !snap.exists) return;
                    const tokens = (snap.exists && snap.data() && snap.data().tokens) || {};
                    linkGerenteAtualizar(tokens[token] || null);
                }, err => { console.warn('Link do gerente:', err); linkGerenteAtualizar(null); });
            };
            linkGerenteUnsub = colCofres().doc(token).onSnapshot(snap => {
                if (snap.metadata && snap.metadata.fromCache && !snap.exists) return;
                if (!snap.exists) {
                    // Cofre não existe: link antigo (1ª versão) ou desativado.
                    if (linkGerente.estado === 'ok' && linkGerente.viaCofre) { linkGerenteAtualizar(null); return; }
                    legado(); return;
                }
                const data = snap.data() || {};
                linkGerente.viaCofre = true;
                aplicarCofreNoGerente(data);
                linkGerenteAtualizar(data.managerId || null);
            }, err => { console.warn('Cofre do gerente:', err); legado(); });
            return true;
        }

        // ---- Gerente: metas dos corretores da equipe dele ----
        function abrirMetasEquipeGerente() {
            if (typeof quickRankingMode !== 'undefined') quickRankingMode = 'corretor';
            const m = document.getElementById('metasCorretorModal');
            if (m && !m.classList.contains('hidden')) m.classList.add('hidden');
            toggleMetasCorretorModal();
        }
        // Gerente não mexe na própria meta nem em quem não é da equipe (a meta dele é do diretor).
        function gerentePodeEditarMeta(nome) {
            const m = linkGerenteManager();
            return !!m && linkGerente.estado === 'ok' && orgPersonKey(nome) !== orgPersonKey(m.name) && pessoaNaEquipeDe(nome, m);
        }
        function salvarMetaGerente(nome, campo, n) {
            if (!gerentePodeEditarMeta(nome)) { showToast('A sua meta é definida pelo diretor.', true); return; }
            metasPorCorretor[nome] = Object.assign({}, metasPorCorretor[nome] || {}, { [campo]: n });
            (metasPendentesGerente[nome] = metasPendentesGerente[nome] || {})[campo] = n;
            if (typeof drawQuickRankings === 'function') drawQuickRankings();
            if (activeView === 'organograma') renderOrganograma();
            if (!fbDb || !linkGerente.viaCofre) { showToast('Este link é da versão antiga — peça ao diretor um link novo para salvar metas.', true); return; }
            colCofres().doc(linkGerente.token).update(new firebase.firestore.FieldPath('metasPendentes', nome, campo), n, '_metasEm', Date.now())
                .then(() => showToast(`Meta de ${nome} salva.`))
                .catch(err => { console.warn('Meta do gerente:', err); showToast('Não deu para salvar a meta (regra do Firebase). Avise o diretor.', true); });
        }

        // ---- Diretor: cofres atualizados (contatos da equipe) e metas dos gerentes aplicadas ----
        let cofresDiretorUnsub = null, cofresDiretor = {}, cofresSyncTimer = null, cofresRegraFalta = false;
        function contatosDaEquipe(manager) {
            const out = {};
            (prospeccaoDataset || []).forEach(r => {
                if (!r || !r.ID || !pessoaNaEquipeDe(r.Corretor, manager)) return;
                const c = contatoProspeccao(r.ID);
                if (c && (c.tel || c.email)) out[r.ID] = c;
            });
            return out;
        }
        const assinaturaContatos = obj => { const ks = Object.keys(obj).sort(); let h = 0; const s = ks.map(k => k + ':' + (obj[k].tel || '') + (obj[k].email || '')).join('|'); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return ks.length + '-' + h; };
        function sincronizarCofresDiretor() {
            clearTimeout(cofresSyncTimer);
            cofresSyncTimer = setTimeout(() => {
                if (!isDiretor || !fbDb || linkGerente) return;
                if (!Object.keys(contatosProspeccao || {}).length || !(prospeccaoDataset || []).length) return;
                Object.entries(cofresDiretor).forEach(([token, data]) => {
                    const manager = (organograma || []).find(n => n.id === data.managerId);
                    if (!manager) return;
                    const contatos = contatosDaEquipe(manager), sig = assinaturaContatos(contatos);
                    if (sig === data.contatosSig) return;
                    colCofres().doc(token).update({ contatos, contatosSig: sig, _updatedAt: Date.now() }).catch(err => console.warn('Cofre (contatos):', err));
                });
            }, 4000);
        }
        function aplicarMetasDosGerentes() {
            if (!isDiretor || !fbDb || linkGerente) return;
            let mudou = false;
            Object.entries(cofresDiretor).forEach(([token, data]) => {
                const pend = data.metasPendentes || {};
                if (!Object.keys(pend).length) return;
                const manager = (organograma || []).find(n => n.id === data.managerId);
                Object.entries(pend).forEach(([nome, campos]) => {
                    // Só vale para corretores da equipe daquele gerente (e nunca a meta dele).
                    if (!manager || orgPersonKey(nome) === orgPersonKey(manager.name) || !pessoaNaEquipeDe(nome, manager)) return;
                    metasPorCorretor[nome] = Object.assign({}, metasPorCorretor[nome] || {}, campos || {});
                    mudou = true;
                });
                colCofres().doc(token).update({ metasPendentes: {}, _metasEm: Date.now() }).catch(err => console.warn('Cofre (metas):', err));
            });
            if (mudou) {
                saveLocalSetting(`${appId}-metas-corretor`, JSON.stringify(metasPorCorretor));
                pushCloudSettings();
                if (typeof drawQuickRankings === 'function') drawQuickRankings();
                if (typeof applyFilters === 'function') applyFilters();
            }
        }
        // Chamado no bootApp: acompanha o login do diretor.
        function iniciarCofresDiretor() {
            if (linkGerente || !fbDb || typeof firebase === 'undefined' || !firebase.auth) return;
            firebase.auth().onAuthStateChanged(user => {
                if (cofresDiretorUnsub) { cofresDiretorUnsub(); cofresDiretorUnsub = null; }
                cofresDiretor = {};
                if (!user) return;
                cofresDiretorUnsub = colCofres().onSnapshot(snap => {
                    cofresRegraFalta = false;
                    cofresDiretor = {}; snap.forEach(d => { cofresDiretor[d.id] = d.data() || {}; });
                    aplicarMetasDosGerentes();
                    sincronizarCofresDiretor();
                }, err => { cofresRegraFalta = err && err.code === 'permission-denied'; console.warn('Cofres dos gerentes:', err); });
            });
            // Contatos chegam/atualizam depois (Prospecção, nuvem privada): reconfere os cofres de tempos em tempos.
            setInterval(() => { if (isDiretor && Object.keys(cofresDiretor).length) sincronizarCofresDiretor(); }, 60000);
        }

        // ---- Diretor: gerar / copiar / desativar os links ----
        let linksGerentesTokens = {};
        const linkGerenteUrl = token => `${location.origin}${location.pathname}?g=${encodeURIComponent(token)}`;
        function novoTokenGerente() {
            const b = new Uint8Array(16); crypto.getRandomValues(b);
            return Array.from(b, x => x.toString(36).padStart(2, '0')).join('').slice(0, 22);
        }
        function fecharLinksGerentes() { const m = document.getElementById('linksGerentesModal'); if (m) m.remove(); }
        async function abrirLinksGerentes() {
            if (!isDiretor) { showToast('Entre como diretor para gerar os links.', true); return; }
            fecharLinksGerentes();
            document.body.insertAdjacentHTML('beforeend', `<div id="linksGerentesModal" class="fixed inset-0 z-[49] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3" onclick="if (event.target === this) fecharLinksGerentes()">
                <div class="w-full max-w-2xl bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl p-5 max-h-[calc(100vh-1.5rem)] overflow-y-auto">
                    <div class="flex items-center justify-between gap-2 mb-1"><div class="text-base font-black text-white"><i class="fa-solid fa-link text-sky-400 mr-2"></i>Links dos gerentes</div><button onclick="fecharLinksGerentes()" class="text-slate-400 hover:text-white h-8 w-8" aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button></div>
                    <p class="text-[12px] text-slate-400 mb-4">Cada gerente abre o BI só com a equipe dele, já na aba Equipe: números, raio-x, clientes com telefone e e-mail, e as metas dos corretores dele para ajustar. "Novo link" desativa o anterior na hora.</p>
                    <div id="linksGerentesRegra"></div>
                    <div id="linksGerentesLista" class="space-y-2"><p class="text-sm text-slate-500">Carregando…</p></div>
                    <p class="text-[11px] text-amber-300/80 mt-4"><i class="fa-solid fa-triangle-exclamation mr-1"></i>O link funciona como uma chave: quem tiver ele entra sem senha e vê os contatos dos clientes daquela equipe. Mande só para o gerente e use "Novo link" se ele vazar.</p>
                </div></div>`);
            await carregarLinksGerentes();
            renderLinksGerentes();
        }
        async function carregarLinksGerentes() {
            linksGerentesTokens = {};
            if (!fbDb) return;
            try {
                const snap = await colCofres().get();
                snap.forEach(d => { const data = d.data() || {}; if (data.managerId) linksGerentesTokens[d.id] = data.managerId; });
                cofresRegraFalta = false;
            } catch (e) { cofresRegraFalta = e && e.code === 'permission-denied'; console.warn(e); }
            // Migra os links da 1ª versão (lista pública) para cofres e apaga a lista.
            try {
                const leg = await docLinksLegado().get();
                const tokens = (leg.exists && leg.data().tokens) || {};
                const pendentes = Object.keys(tokens).filter(t => !linksGerentesTokens[t]);
                if (Object.keys(tokens).length && !cofresRegraFalta) {
                    for (const t of pendentes) { await criarCofre(t, tokens[t]); linksGerentesTokens[t] = tokens[t]; }
                    await docLinksLegado().delete();
                } else if (cofresRegraFalta) Object.assign(linksGerentesTokens, tokens);
            } catch (e) { console.warn('Migração dos links:', e); }
        }
        function criarCofre(token, managerId) {
            const manager = (organograma || []).find(n => n.id === managerId);
            const contatos = manager ? contatosDaEquipe(manager) : {};
            return colCofres().doc(token).set({ managerId, contatos, contatosSig: assinaturaContatos(contatos), metasPendentes: {}, _updatedAt: Date.now() });
        }
        function renderLinksGerentes() {
            const lista = document.getElementById('linksGerentesLista'); if (!lista) return;
            const regra = document.getElementById('linksGerentesRegra');
            if (regra) regra.innerHTML = cofresRegraFalta ? `<div class="mb-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-[12px] text-amber-100"><b>Falta 1 passo no Firebase</b> para os links com contatos funcionarem. No Firebase Console → Firestore → Regras, cole este bloco junto das outras regras e clique em Publicar:<pre class="mt-2 p-2 rounded bg-slate-950 text-[10px] text-emerald-300 whitespace-pre-wrap select-all">${orgEsc(REGRA_COFRES)}</pre></div>` : '';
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
        async function apagarCofresDe(managerId) {
            for (const t of Object.keys(linksGerentesTokens).filter(k => linksGerentesTokens[k] === managerId)) {
                await colCofres().doc(t).delete();
                delete linksGerentesTokens[t];
            }
        }
        async function gerarLinkGerente(managerId) {
            if (!fbDb || !isDiretor) { showToast('Entre como diretor para gerar o link.', true); return; }
            try {
                await apagarCofresDe(managerId);
                const t = novoTokenGerente();
                await criarCofre(t, managerId);
                linksGerentesTokens[t] = managerId;
                cofresRegraFalta = false;
                renderLinksGerentes();
                copiarLinkGerente(managerId);
            } catch (e) {
                console.warn(e);
                cofresRegraFalta = e && e.code === 'permission-denied';
                renderLinksGerentes();
                showToast(cofresRegraFalta ? 'Falta colar a regra no Firebase (veja o aviso na janela).' : 'Não foi possível gerar o link.', true);
            }
        }
        async function desativarLinkGerente(managerId) {
            const g = (organograma || []).find(n => n.id === managerId);
            if (!confirm(`Desativar o link de ${g ? g.name : 'este gerente'}? Quem tiver o link atual deixa de ver o painel.`)) return;
            try { await apagarCofresDe(managerId); renderLinksGerentes(); showToast('Link desativado.'); }
            catch (e) { console.warn(e); showToast('Não foi possível desativar o link.', true); }
        }
        function copiarLinkGerente(managerId) {
            const t = Object.keys(linksGerentesTokens).find(k => linksGerentesTokens[k] === managerId); if (!t) return;
            const url = linkGerenteUrl(t);
            const ok = () => showToast('Link copiado — é só colar no WhatsApp do gerente.');
            if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(ok, () => showToast(url));
            else showToast(url);
        }
        document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.getElementById('linksGerentesModal')) fecharLinksGerentes(); });
