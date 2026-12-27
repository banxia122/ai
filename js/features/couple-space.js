/**
 * couple-space.js — 情侣空间：动态 + 重要日
 * 界面设计参考 B 站（字卡传讯）的情侣空间，只保留「动态」与「重要日」两个功能。
 * 数据：动态存 localforage（getStorageKey('coupleSpaceData')）；
 *       重要日复用 A 站原有的 anniversaries 数组（与旧入口同一份数据）。
 */
(function () {
    var CP_STORAGE_KEY = 'coupleSpaceData';
    var CP_MAX_NOTIF = 50;

    var cpData = { posts: [], notifications: [], nextPartnerPostAt: 0 };
    var cpLoaded = false;
    var cpLoadPromise = null;
    var cpCurrentTab = 'feed';
    var cpShowAllCmts = {};
    var cpAnnType = 'anniversary';
    var cpCheckTimer = null;

    function $(id) { return document.getElementById(id); }
    function pad2(n) { return n < 10 ? '0' + n : '' + n; }
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function randInt(n) { return Math.floor(Math.random() * n); }
    function pick(arr) { return arr[randInt(arr.length)]; }
    function uid(prefix) { return (prefix || 'id') + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6); }

    function myName() {
        try { return (typeof settings !== 'undefined' && settings && settings.myName) || '我'; } catch (e) { return '我'; }
    }
    function partnerName() {
        try { return (typeof settings !== 'undefined' && settings && settings.partnerName) || '梦角'; } catch (e) { return '梦角'; }
    }

    // 头像：直接取聊天顶部的头像
    function avatarSrc(isPartner) {
        var box = document.getElementById(isPartner ? 'partner-avatar' : 'my-avatar');
        if (!box) return '';
        var img = box.querySelector('img');
        var src = img && img.getAttribute('src');
        return src || '';
    }
    function avHtml(isPartner, size) {
        var s = size || 36;
        var src = avatarSrc(isPartner);
        if (src) return '<img src="' + esc(src) + '" alt="">';
        return '<i class="fas fa-user" style="font-size:' + Math.round(s * 0.45) + 'px;"></i>';
    }

    // ── 字卡池 ──
    function replyPool() {
        try {
            if (typeof customReplies !== 'undefined' && Array.isArray(customReplies)) {
                return customReplies.filter(function (x) { return typeof x === 'string' && x.trim(); });
            }
        } catch (e) {}
        return [];
    }
    function withPunct(s) {
        s = String(s || '').trim();
        if (!s) return '';
        if (/[。！？!?…~～."”]$/.test(s)) return s;
        var p = Math.random() < 0.25 ? '！' : (Math.random() < 0.2 ? '……' : '。');
        return s + p;
    }
    function partnerPostText() {
        var pool = replyPool();
        if (!pool.length) return '今天也很想你。';
        var n = 3 + randInt(3); // 3~5 句
        var text = '';
        for (var i = 0; i < n; i++) text += withPunct(pick(pool));
        return text;
    }
    function partnerCommentText() {
        var pool = replyPool();
        if (!pool.length) return '嗯嗯！';
        return withPunct(pick(pool));
    }

    // 梦角互动：发帖/评论后 1~60 分钟随机延迟，到点随机执行“点赞”或“评论/回复”
    function reactionDelay() {
        return (1 + Math.random() * 59) * 60 * 1000;
    }
    // 梦角主动发动态：每隔 2~4 小时随机判断一次；
    // 到点时随机决定发或不发（对半随机，不另外设概率），不管发没发都再排下一次
    function nextPartnerPostDelay() {
        return (2 + Math.random() * 2) * 60 * 60 * 1000;
    }
    // 统一检查间隔 1 分钟（只在内存里比对时间，不发请求、不重绘，开销可忽略）
    var CP_CHECK_INTERVAL = 60 * 1000;

    // ── 存取 ──
    // SESSION_ID 是异步初始化的，必须等它就绪后才能用 getStorageKey
    function cpWaitSessionReady() {
        return new Promise(function (resolve) {
            var tries = 0;
            (function check() {
                try {
                    if (typeof SESSION_ID !== 'undefined' && SESSION_ID) { resolve(true); return; }
                } catch (e) {}
                if (++tries > 120) { resolve(false); return; } // 最多等约 36 秒
                setTimeout(check, 300);
            })();
        });
    }
    function cpLoad() {
        if (cpLoadPromise) return cpLoadPromise;
        cpLoadPromise = (async function () {
            var ready = await cpWaitSessionReady();
            if (!ready) { cpLoadPromise = null; return; }
            try {
                var saved = await localforage.getItem(getStorageKey(CP_STORAGE_KEY));
                if (saved && typeof saved === 'object') {
                    cpData.posts = Array.isArray(saved.posts) ? saved.posts : [];
                    cpData.notifications = Array.isArray(saved.notifications) ? saved.notifications : [];
                    cpData.nextPartnerPostAt = saved.nextPartnerPostAt || 0;
                    // 清理旧版遗留的“定时互动”字段（现在改为即时随机判定）
                    cpData.posts.forEach(function (p) {
                        if (!p) return;
                        delete p.pendingLikeTime;
                        delete p.pendingLikeSilent;
                        delete p.pendingPartnerComment;
                    });
                }
            } catch (e) {
                console.warn('[情侣空间] 读取失败', e);
            }
            cpLoaded = true;
            if (!cpData.nextPartnerPostAt) {
                cpData.nextPartnerPostAt = Date.now() + nextPartnerPostDelay();
                cpSave();
            }
        })();
        return cpLoadPromise;
    }
    async function cpSave() {
        if (!cpLoaded) return;
        try {
            await localforage.setItem(getStorageKey(CP_STORAGE_KEY), cpData);
        } catch (e) {
            console.warn('[情侣空间] 保存失败', e);
        }
    }

    // ── 顶部：头像 + 相遇天数 ──
    function meetDate() {
        try {
            if (typeof messages !== 'undefined' && Array.isArray(messages) && messages.length) {
                var t = new Date(messages[0].timestamp);
                if (!isNaN(t.getTime())) return t;
            }
        } catch (e) {}
        return null;
    }
    function cpRefreshHeader() {
        var pt = $('cp-bav-partner');
        var me = $('cp-bav-me');
        if (pt) pt.innerHTML = avHtml(true, 80);
        if (me) me.innerHTML = avHtml(false, 80);
        var txt = $('cp-days-text');
        if (txt) {
            var meet = meetDate() || new Date();
            var days = Math.max(0, Math.floor((Date.now() - meet.getTime()) / 86400000));
            txt.innerHTML = '<div class="cp-days-title">相遇 已经</div>' +
                '<div class="cp-days-line"><span class="cp-days-num">' + days.toLocaleString('zh-CN') + '</span><span class="cp-days-unit">天</span></div>';
        }
    }

    // ── 打开 / 关闭页面 ──
    function isCpOpen() {
        var page = $('couple-space-page');
        return !!(page && page.classList.contains('cp-open'));
    }
    function cpOpenSpace() {
        var page = $('couple-space-page');
        if (!page) return;
        cpRefreshHeader();
        page.style.display = 'flex';
        requestAnimationFrame(function () {
            requestAnimationFrame(function () { page.classList.add('cp-open'); });
        });
        var ready = function () {
            cpCheckStatus();
            cpSwitchTab(cpCurrentTab || 'feed');
            cpUpdateBadge();
        };
        if (!cpLoaded) cpLoad().then(ready); else ready();
    }
    function cpCloseSpace() {
        var page = $('couple-space-page');
        if (!page) return;
        page.classList.remove('cp-open');
        cpCloseAllSheets();
        setTimeout(function () { if (!page.classList.contains('cp-open')) page.style.display = 'none'; }, 300);
    }
    function cpSwitchTab(tab) {
        cpCurrentTab = (tab === 'ann') ? 'ann' : 'feed';
        var panels = document.querySelectorAll('#couple-space-page .cp-panel');
        for (var i = 0; i < panels.length; i++) panels[i].classList.remove('cp-panel-active');
        var panel = $('cp-panel-' + cpCurrentTab);
        if (panel) panel.classList.add('cp-panel-active');
        var pills = document.querySelectorAll('#couple-space-page .cp-pill');
        for (var j = 0; j < pills.length; j++) pills[j].classList.remove('cp-pill-on');
        var btn = $('cpp-' + cpCurrentTab);
        if (btn) btn.classList.add('cp-pill-on');
        var fab = $('cp-feed-fab');
        if (fab) fab.classList.toggle('cp-fab-hidden', cpCurrentTab !== 'feed');
        var pop = $('cp-notif-popup');
        if (pop) pop.style.display = 'none';
        if (cpCurrentTab === 'feed') cpRenderFeed(); else cpRenderAnn();
    }

    // ── 动态：渲染 ──
    function findPost(id) {
        for (var i = 0; i < cpData.posts.length; i++) {
            if (String(cpData.posts[i].id) === String(id)) return cpData.posts[i];
        }
        return null;
    }
    function fmtTime(ts) {
        var d = new Date(ts), now = new Date();
        var hm = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
        if (d.getFullYear() === now.getFullYear()) {
            return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + hm;
        }
        return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + hm;
    }
    function cmtSectionHtml(post) {
        var cmts = post.comments || [];
        var showAll = !!cpShowAllCmts[post.id];
        var shown = showAll ? cmts : cmts.slice(0, 3);
        var html = '';
        shown.forEach(function (c) {
            var isP = c.authorType === 'partner';
            var nm = isP ? partnerName() : myName();
            var reply = c.replyTo
                ? ' <span class="cp-cmt-reply-word">回复</span> <span class="cp-cmt-reply-target">' + esc(c.replyTo.authorName) + '</span>'
                : '';
            var dot = (isP && c.isNew) ? '<span class="cp-cmt-newdot"></span>' : '';
            html += '<div class="cp-cmt-item"><div class="cp-cmt-content">' +
                '<span class="cp-cmt-name">' + esc(nm) + '</span>' + reply + '：<span>' + esc(c.text) + '</span>' + dot +
                '</div></div>';
        });
        if (cmts.length > 3 && !showAll) {
            html += '<div class="cp-show-all-cmt" onclick="cpShowAllComments(\'' + post.id + '\')">查看全部 ' + cmts.length + ' 条评论</div>';
        }
        if (!cmts.length) {
            html += '<div class="cp-cmt-empty">还没有评论，说点什么吧~</div>';
        }
        return '<div class="cp-cmt-section" id="cp-cmt-' + post.id + '">' +
            (html ? '<div class="cp-cmt-list">' + html + '</div>' : '') +
            '<div class="cp-cmt-input-row">' +
                '<div class="cp-cmt-input-av">' + avHtml(false, 28) + '</div>' +
                '<input type="text" class="cp-cmt-input-inline" id="cp-ci-' + post.id + '" placeholder="说点什么…" ' +
                    'onkeydown="if(event.key===\'Enter\'){event.preventDefault();cpSendComment(\'' + post.id + '\');}">' +
                '<button class="cp-cmt-send" onclick="cpSendComment(\'' + post.id + '\')" title="发送"><i class="fas fa-paper-plane"></i></button>' +
            '</div>' +
        '</div>';
    }
    function postCardHtml(post) {
        var isPartner = post.type === 'partner';
        var name = isPartner ? partnerName() : myName();
        var likeOn = !!post.userLiked;
        var likeCount = (post.partnerLiked ? 1 : 0) + (post.userLiked ? 1 : 0);
        var cmts = post.comments || [];
        var hasNew = !!(post.isNewForUser || cmts.some(function (c) { return c.authorType === 'partner' && c.isNew; }));
        var likers = [];
        if (post.partnerLiked) likers.push(partnerName());
        if (post.userLiked) likers.push(myName());
        var body = esc(post.text).replace(/\n/g, '<br>');
        return '<div class="cp-post" data-pid="' + post.id + '">' +
            '<div class="cp-post-top">' +
                '<div class="cp-post-av">' + avHtml(isPartner, 36) + '</div>' +
                '<div class="cp-post-name">' + esc(name) + (hasNew ? '<span class="cp-cmt-newdot" style="margin-left:6px;"></span>' : '') + '</div>' +
                (isPartner ? '<div style="width:24px;"></div>'
                    : '<button class="cp-post-del" onclick="event.stopPropagation();cpDeletePost(\'' + post.id + '\')" title="删除"><i class="fas fa-trash-alt"></i></button>') +
            '</div>' +
            '<div class="cp-post-body">' + body + '</div>' +
            '<div class="cp-post-foot">' +
                '<span class="cp-post-date">' + fmtTime(post.timestamp) + '</span>' +
                '<button class="cp-like-btn' + (likeOn ? ' on' : '') + '" id="cp-lbtn-' + post.id + '" onclick="event.stopPropagation();cpToggleLike(\'' + post.id + '\')">' +
                    '<i class="' + (likeOn ? 'fas' : 'far') + ' fa-heart"></i><span id="cp-lc-' + post.id + '">' + (likeCount > 0 ? ' ' + likeCount : '') + '</span>' +
                '</button>' +
                '<button class="cp-cmt-btn" onclick="event.stopPropagation();cpFocusCmt(\'' + post.id + '\')">' +
                    '<i class="far fa-comment"></i><span id="cp-cc-' + post.id + '">' + (cmts.length > 0 ? ' ' + cmts.length : '') + '</span>' +
                '</button>' +
            '</div>' +
            '<div class="cp-likes-row" id="cp-lr-' + post.id + '" style="display:' + (likers.length ? 'flex' : 'none') + ';">' +
                (likers.length ? '<i class="fas fa-heart"></i><span>' + esc(likers.join('、')) + ' 赞了</span>' : '') +
            '</div>' +
            cmtSectionHtml(post) +
        '</div>';
    }
    function cpRenderFeed() {
        var list = $('cp-feed-list');
        if (!list) return;
        if (!cpData.posts.length) {
            list.innerHTML = '<div class="cp-empty"><i class="fas fa-wind"></i><div class="cp-empty-label">还没有动态<br>来发第一条吧~</div></div>';
            cpUpdateBadge();
            return;
        }
        var posts = cpData.posts.slice().sort(function (a, b) { return b.timestamp - a.timestamp; });
        list.innerHTML = posts.map(postCardHtml).join('');
        // 打开动态即视为已读
        var changed = false;
        posts.forEach(function (p) {
            if (p.isNewForUser) { p.isNewForUser = false; changed = true; }
            (p.comments || []).forEach(function (c) { if (c.isNew) { c.isNew = false; changed = true; } });
        });
        if (changed) cpSave();
        cpUpdateBadge();
    }
    function cpRerenderCmts(postId) {
        var post = findPost(postId);
        var old = $('cp-cmt-' + postId);
        if (!post || !old) return;
        var tmp = document.createElement('div');
        tmp.innerHTML = cmtSectionHtml(post);
        if (tmp.firstChild) old.replaceWith(tmp.firstChild);
        var cc = $('cp-cc-' + postId);
        if (cc) cc.textContent = (post.comments || []).length > 0 ? ' ' + post.comments.length : '';
    }
    function cpMaybeRefreshFeed() {
        if (!isCpOpen() || cpCurrentTab !== 'feed') return;
        var ae = document.activeElement;
        if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) return;
        cpRenderFeed();
    }

    // ── 动态：交互 ──
    function cpToggleLike(postId) {
        var p = findPost(postId);
        if (!p) return;
        p.userLiked = !p.userLiked;
        cpSave();
        var btn = $('cp-lbtn-' + postId);
        if (btn) {
            btn.classList.toggle('on', p.userLiked);
            var icon = btn.querySelector('i');
            if (icon) icon.className = (p.userLiked ? 'fas' : 'far') + ' fa-heart';
        }
        var count = (p.partnerLiked ? 1 : 0) + (p.userLiked ? 1 : 0);
        var lc = $('cp-lc-' + postId);
        if (lc) lc.textContent = count > 0 ? ' ' + count : '';
        var likers = [];
        if (p.partnerLiked) likers.push(partnerName());
        if (p.userLiked) likers.push(myName());
        var lr = $('cp-lr-' + postId);
        if (lr) {
            lr.style.display = likers.length ? 'flex' : 'none';
            lr.innerHTML = likers.length ? '<i class="fas fa-heart"></i><span>' + esc(likers.join('、')) + ' 赞了</span>' : '';
        }
    }
    function cpSendComment(postId) {
        var inp = $('cp-ci-' + postId);
        if (!inp) return;
        var text = (inp.value || '').trim();
        if (!text) return;
        var p = findPost(postId);
        if (!p) return;
        p.comments = p.comments || [];
        p.comments.push({ id: uid('c'), authorType: 'user', text: text, timestamp: Date.now(), isNew: false, replyTo: null });
        // 梦角回复：1~60 分钟随机延迟后触发（新评论会覆盖上一条待回复）
        p.pendingReply = { text: partnerCommentText(), time: Date.now() + reactionDelay(), replyTo: { authorName: myName() } };
        cpSave();
        cpRerenderCmts(postId);
    }
    function cpShowAllComments(postId) {
        cpShowAllCmts[postId] = true;
        cpRerenderCmts(postId);
    }
    function cpFocusCmt(postId) {
        var inp = $('cp-ci-' + postId);
        if (inp) inp.focus();
    }
    function cpDeletePost(postId) {
        if (!confirm('确定删除这条动态吗？')) return;
        cpData.posts = cpData.posts.filter(function (p) { return String(p.id) !== String(postId); });
        delete cpShowAllCmts[postId];
        cpSave();
        cpRenderFeed();
    }

    // ── 动态：发帖 ──
    function cpOpenCompose() {
        var ta = $('cp-compose-text');
        if (ta) ta.value = '';
        cpOpenSheet('cp-compose-sheet');
        setTimeout(function () { if (ta) ta.focus(); }, 350);
    }
    function cpCloseCompose() { cpCloseSheet('cp-compose-sheet'); }
    function cpSubmitPost() {
        var ta = $('cp-compose-text');
        if (!ta) return;
        var text = (ta.value || '').trim();
        if (!text) {
            if (typeof showNotification === 'function') showNotification('说点什么再发布吧', 'warning');
            return;
        }
        var now = Date.now();
        var post = {
            id: uid('post'), type: 'user', text: text, timestamp: now,
            userLiked: false, partnerLiked: false, comments: [], isNewForUser: false
        };
        cpData.posts.unshift(post);
        // 梦角互动：1~60 分钟随机延迟后，随机点赞或评论（二选一）
        post.pendingReaction = { action: Math.random() < 0.5 ? 'like' : 'comment', time: now + reactionDelay() };
        cpSave();
        cpCloseCompose();
        cpSwitchTab('feed');
        if (typeof showNotification === 'function') showNotification('动态已发布', 'success');
        if (typeof playSound === 'function') playSound('send');
    }

    // ── 互动通知（铃铛） ──
    function cpPushNotif(type, postId) {
        var texts = {
            newPost: partnerName() + '发了新动态',
            liked: partnerName() + '为你的动态点了赞',
            commented: partnerName() + '评论了你的动态',
            replied: partnerName() + '回复了你'
        };
        cpData.notifications.unshift({
            id: uid('n'), type: type, postId: postId,
            text: texts[type] || type, timestamp: Date.now(), read: false
        });
        if (cpData.notifications.length > CP_MAX_NOTIF) cpData.notifications.length = CP_MAX_NOTIF;
        cpSave();
        cpUpdateBadge();
        var cpPage = $('couple-space-page');
        var cpInView = isCpOpen() || !!(cpPage && cpPage.style.display === 'flex');
        if (!cpInView && typeof showNotification === 'function') {
            showNotification(texts[type] || '梦角有新互动', 'info', 3500);
        }
    }
    function cpUpdateBadge() {
        var dot = $('cp-bell-dot');
        if (dot) dot.style.display = (cpData.notifications || []).some(function (n) { return !n.read; }) ? 'block' : 'none';
    }
    function cpRenderBell() {
        var pop = $('cp-notif-popup');
        if (!pop) return;
        var icons = { newPost: '📸', liked: '❤️', commented: '💬', replied: '💬' };
        var notifs = (cpData.notifications || []).slice(0, 15);
        var html = '<div class="cp-notif-hd">互动通知</div>';
        if (!notifs.length) {
            html += '<div class="cp-notif-empty">暂无通知</div>';
        } else {
            notifs.forEach(function (n) {
                var d = new Date(n.timestamp);
                var ts = (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
                html += '<div class="cp-notif-item' + (n.read ? '' : ' cp-notif-unread') + '" onclick="cpClickNotif(\'' + n.id + '\')">' +
                    '<span style="font-size:18px;flex-shrink:0;">' + (icons[n.type] || '🔔') + '</span>' +
                    '<div style="flex:1;min-width:0;">' +
                        '<div style="font-size:13px;color:var(--text-primary);line-height:1.4;">' + esc(n.text) + '</div>' +
                        '<div style="font-size:11px;color:var(--text-secondary);margin-top:2px;">' + ts + '</div>' +
                    '</div>' +
                    (n.read ? '' : '<div style="width:7px;height:7px;background:var(--accent-color);border-radius:50%;flex-shrink:0;margin-top:4px;"></div>') +
                '</div>';
            });
        }
        pop.innerHTML = html;
    }
    function cpOpenBell() {
        var pop = $('cp-notif-popup');
        if (!pop) return;
        if (pop.style.display !== 'none') { pop.style.display = 'none'; return; }
        cpRenderBell();
        pop.style.display = 'block';
        setTimeout(function () {
            function onDoc(e) {
                if (!pop.contains(e.target) && !(e.target.closest && e.target.closest('#cp-bell-btn'))) {
                    pop.style.display = 'none';
                    document.removeEventListener('click', onDoc);
                }
            }
            document.addEventListener('click', onDoc);
        }, 50);
    }
    function cpClickNotif(notifId) {
        var n = null;
        for (var i = 0; i < (cpData.notifications || []).length; i++) {
            if (String(cpData.notifications[i].id) === String(notifId)) { n = cpData.notifications[i]; break; }
        }
        if (n) { n.read = true; cpSave(); }
        var pop = $('cp-notif-popup');
        if (pop) pop.style.display = 'none';
        cpUpdateBadge();
        cpSwitchTab('feed');
        if (n && n.postId) {
            setTimeout(function () {
                var card = document.querySelector('#cp-feed-list .cp-post[data-pid="' + n.postId + '"]');
                if (card && card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 120);
        }
    }

    // ── 梦角主动发动态（随机触发） ──
    function cpCreatePartnerPost() {
        var post = {
            id: uid('post'), type: 'partner', text: partnerPostText(), timestamp: Date.now(),
            userLiked: false, partnerLiked: false, comments: [], isNewForUser: true
        };
        cpData.posts.unshift(post);
        cpPushNotif('newPost', post.id);
    }
    async function cpCheckInteractions() {
        if (!cpLoaded) return;
        var now = Date.now();
        var changed = false;
        (cpData.posts || []).forEach(function (p) {
            if (p.pendingReaction && now >= p.pendingReaction.time) {
                var act = p.pendingReaction.action;
                p.pendingReaction = null;
                changed = true;
                if (act === 'like') {
                    if (!p.partnerLiked) {
                        p.partnerLiked = true;
                        cpPushNotif('liked', p.id);
                    }
                } else {
                    p.comments = p.comments || [];
                    p.comments.push({
                        id: uid('c'), authorType: 'partner', text: partnerCommentText(),
                        timestamp: now, isNew: true, replyTo: null
                    });
                    cpPushNotif(p.type === 'user' ? 'commented' : 'replied', p.id);
                }
            }
            if (p.pendingReply && now >= p.pendingReply.time) {
                var pr = p.pendingReply;
                p.pendingReply = null;
                changed = true;
                p.comments = p.comments || [];
                p.comments.push({
                    id: uid('c'), authorType: 'partner', text: pr.text || partnerCommentText(),
                    timestamp: now, isNew: true, replyTo: pr.replyTo || null
                });
                cpPushNotif('replied', p.id);
            }
        });
        if (changed) {
            cpSave();
            cpMaybeRefreshFeed();
            cpUpdateBadge();
        }
    }
    // 梦角主动发动态：到点后随机决定发或不发，再随机排下一次（2~4 小时后）
    function cpCheckPartnerPost() {
        if (!cpLoaded) return;
        var now = Date.now();
        var changed = false;
        if (!cpData.nextPartnerPostAt) {
            cpData.nextPartnerPostAt = now + nextPartnerPostDelay();
            changed = true;
        } else if (now >= cpData.nextPartnerPostAt) {
            cpData.nextPartnerPostAt = now + nextPartnerPostDelay();
            // 可以发帖，也可以不发帖：纯随机决定
            if (Math.random() < 0.5) cpCreatePartnerPost();
            changed = true;
        }
        if (changed) {
            cpSave();
            cpMaybeRefreshFeed();
            cpUpdateBadge();
        }
    }
    async function cpCheckStatus() {
        await cpCheckInteractions();
        cpCheckPartnerPost();
    }

    // ── 重要日（复用 anniversaries 数据） ──
    function cpParseDate(s) {
        if (!s) return null;
        var parts = String(s).split('-');
        if (parts.length !== 3) return null;
        var d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        return isNaN(d.getTime()) ? null : d;
    }
    function annDateStr(d) {
        var dow = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
        return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 星期' + dow;
    }
    function annCardHtml(name, dateObj, days, isCD, id) {
        var tag = isCD ? '倒数' : '已过';
        var del = (id !== null && id !== undefined)
            ? '<button class="cp-ann-del" onclick="cpDeleteAnn(\'' + String(id) + '\')" title="删除"><i class="fas fa-trash-alt"></i></button>'
            : '';
        return '<div class="cp-ann-card">' +
            '<div class="cp-ann-left">' +
                '<div class="cp-ann-name">' + esc(name) + '<span class="cp-ann-tag">' + tag + '</span>' + del + '</div>' +
                '<div class="cp-ann-date">起始于：' + annDateStr(dateObj) + '</div>' +
            '</div>' +
            '<div class="cp-ann-right">' +
                '<div class="cp-ann-num">' + days.toLocaleString('zh-CN') + '</div>' +
                '<div class="cp-ann-unit">天</div>' +
            '</div>' +
        '</div>';
    }
    function cpRenderAnn() {
        var list = $('cp-ann-list');
        if (!list) return;
        var now = Date.now();
        var html = '';
        var meet = meetDate() || new Date();
        var meetDays = Math.max(0, Math.floor((now - meet.getTime()) / 86400000));
        html += annCardHtml('相遇', meet, meetDays, false, null);
        var arr = [];
        try {
            if (typeof anniversaries !== 'undefined' && Array.isArray(anniversaries)) arr = anniversaries.slice();
        } catch (e) {}
        arr.sort(function (a, b) { return (b.id || 0) - (a.id || 0); });
        arr.forEach(function (a) {
            var d = cpParseDate(a.date);
            if (!d) return;
            var isCD = a.type === 'countdown';
            var days = isCD
                ? Math.max(0, Math.ceil((d.getTime() - now) / 86400000))
                : Math.max(0, Math.floor((now - d.getTime()) / 86400000));
            html += annCardHtml(a.name || '未命名', d, days, isCD, a.id);
        });
        list.innerHTML = '<div class="cp-ann-list">' + html + '</div>';
    }
    function cpOpenAnnSheet() {
        var n = $('cp-ann-input-name'), d = $('cp-ann-input-date');
        if (n) n.value = '';
        if (d) d.value = '';
        cpSetAnnType('anniversary');
        cpOpenSheet('cp-ann-sheet');
    }
    function cpCloseAnnSheet() { cpCloseSheet('cp-ann-sheet'); }
    function cpSetAnnType(type) {
        cpAnnType = (type === 'countdown') ? 'countdown' : 'anniversary';
        var btns = document.querySelectorAll('.cp-ann-type-btn');
        for (var i = 0; i < btns.length; i++) {
            btns[i].classList.toggle('active', btns[i].getAttribute('data-type') === cpAnnType);
        }
        var desc = $('cp-ann-type-desc');
        if (desc) {
            desc.textContent = cpAnnType === 'anniversary'
                ? '记录从某一天到今天已经走过了多少天，适合相识日、纪念日等。'
                : '记录到未来某一天还剩下多少天，适合生日、旅行、重要考试等。';
        }
    }
    function cpSaveAnn() {
        var name = ($('cp-ann-input-name') && $('cp-ann-input-name').value || '').trim();
        var date = ($('cp-ann-input-date') && $('cp-ann-input-date').value || '').trim();
        if (!name || !date) {
            if (typeof showNotification === 'function') showNotification('请填写名称和日期', 'warning');
            return;
        }
        try {
            if (typeof anniversaries !== 'undefined' && Array.isArray(anniversaries)) {
                anniversaries.push({ id: Date.now(), name: name, date: date, type: cpAnnType });
                if (typeof throttledSaveData === 'function') throttledSaveData();
            }
        } catch (e) { console.warn('[情侣空间] 保存重要日失败', e); }
        cpCloseAnnSheet();
        cpRenderAnn();
        if (typeof showNotification === 'function') showNotification('重要日已添加', 'success');
        if (typeof playSound === 'function') playSound('anniversary');
    }
    function cpDeleteAnn(id) {
        if (!confirm('确定要删除这条重要日吗？')) return;
        try {
            if (typeof anniversaries !== 'undefined' && Array.isArray(anniversaries)) {
                anniversaries = anniversaries.filter(function (a) { return String(a.id) !== String(id); });
                if (typeof throttledSaveData === 'function') throttledSaveData();
            }
        } catch (e) { console.warn('[情侣空间] 删除重要日失败', e); }
        cpRenderAnn();
        if (typeof showNotification === 'function') showNotification('已删除', 'success');
    }

    // ── 抽屉 ──
    function cpOpenSheet(id) {
        var sheet = $(id);
        if (!sheet) return;
        var ov = $('cp-overlay');
        if (ov) ov.classList.add('cp-overlay-on');
        sheet.classList.add('cp-sheet-open');
    }
    function cpCloseSheet(id) {
        var sheet = $(id);
        if (sheet) sheet.classList.remove('cp-sheet-open');
        var anyOpen = document.querySelector('.cp-sheet.cp-sheet-open');
        var ov = $('cp-overlay');
        if (ov && !anyOpen) ov.classList.remove('cp-overlay-on');
    }
    function cpCloseAllSheets() {
        var sheets = document.querySelectorAll('.cp-sheet.cp-sheet-open');
        for (var i = 0; i < sheets.length; i++) sheets[i].classList.remove('cp-sheet-open');
        var ov = $('cp-overlay');
        if (ov) ov.classList.remove('cp-overlay-on');
        var pop = $('cp-notif-popup');
        if (pop) pop.style.display = 'none';
    }

    // ── 暴露给内联事件 ──
    window.cpOpenSpace = cpOpenSpace;
    window.cpCloseSpace = cpCloseSpace;
    window.cpSwitchTab = cpSwitchTab;
    window.cpOpenCompose = cpOpenCompose;
    window.cpCloseCompose = cpCloseCompose;
    window.cpSubmitPost = cpSubmitPost;
    window.cpToggleLike = cpToggleLike;
    window.cpSendComment = cpSendComment;
    window.cpDeletePost = cpDeletePost;
    window.cpShowAllComments = cpShowAllComments;
    window.cpFocusCmt = cpFocusCmt;
    window.cpOpenBell = cpOpenBell;
    window.cpClickNotif = cpClickNotif;
    window.cpDeleteAnn = cpDeleteAnn;
    window.cpOpenAnnSheet = cpOpenAnnSheet;
    window.cpCloseAnnSheet = cpCloseAnnSheet;
    window.cpSetAnnType = cpSetAnnType;
    window.cpSaveAnn = cpSaveAnn;
    window.cpCloseAllSheets = cpCloseAllSheets;
    window.cpCheckStatus = cpCheckStatus;
    window.cpRenderFeed = cpRenderFeed;

    // ── 初始化 ──
    function cpInit() {
        if (cpInit._done) return;
        cpInit._done = true;
        var openBtn = $('couple-space-btn');
        if (openBtn) openBtn.addEventListener('click', cpOpenSpace);
        var closeBtn = $('cp-close-btn');
        if (closeBtn) closeBtn.addEventListener('click', cpCloseSpace);
        var bellBtn = $('cp-bell-btn');
        if (bellBtn) bellBtn.addEventListener('click', function (e) { e.stopPropagation(); cpOpenBell(); });
        var addAnnBtn = $('cp-ann-add-btn');
        if (addAnnBtn) addAnnBtn.addEventListener('click', cpOpenAnnSheet);
        cpLoad().then(function () {
            cpUpdateBadge();
        });
        if (!cpCheckTimer) {
            cpCheckTimer = setInterval(function () { if (cpLoaded) cpCheckStatus(); }, CP_CHECK_INTERVAL);
        }
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', cpInit);
    } else {
        cpInit();
    }
})();
