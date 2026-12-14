/**
 * 床头面板前端 —— 只依赖 websocket-proxy 的 init / call_service / state_change 协议
 * 全部 ES5 写法，兼容 Kindle 那套 2011 年的 WebKit
 */
(function () {
    'use strict';

    var S = {};        // entityId -> { s: 状态, a: 属性 }
    var pending = {};  // entityId -> { until: 时间戳, data: {...}, state: 'on'|'off' }
    var ws = null;
    var retry = 0;
    var pingTimer = null;
    var lastMinute = '';

    /* ---------------- 小工具 ---------------- */

    function $(id) { return document.getElementById(id); }

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function num(v, dec) {
        var n = parseFloat(v);
        if (isNaN(n)) return '--';
        return n.toFixed(dec);
    }

    function st(id) { return (id && S[id]) ? S[id] : null; }
    function attr(id, k) { var o = st(id); return (o && o.a) ? o.a[k] : undefined; }

    // 配置里可以写 'sensor.xxx'，也可以写 'sensor.xxx|属性名' 取属性（湿度、水量常用）
    function refEntity(ref) {
        if (!ref) return '';
        return String(ref).split('|')[0];
    }

    function refVal(ref) {
        if (!ref) return null;
        var p = String(ref).split('|');
        if (p.length > 1) {
            var a = attr(p[0], p[1]);
            return (a === undefined) ? null : a;
        }
        var o = st(ref);
        return o ? o.s : null;
    }

    function isOn(id) {
        var p = pending[id];
        if (p && p.state && Date.now() < p.until) return p.state === 'on';
        var o = st(id);
        return !!o && (o.s === 'on' || o.s === 'open' || o.s === 'playing');
    }

    function isWait(id) {
        var p = pending[id];
        return !!(p && Date.now() < p.until);
    }

    function eff(id, key, cur) {
        var p = pending[id];
        if (p && p.data && p.data[key] !== undefined && Date.now() < p.until) return p.data[key];
        return cur;
    }

    /* ---------------- 搭建骨架 ---------------- */

    function collectEntities() {
        var list = [], i;
        function add(x) {
            x = refEntity(x);
            if (x && list.indexOf(x) < 0) list.push(x);
        }
        add(CONFIG.weather);
        add(CONFIG.outdoorTemp);
        if (CONFIG.sun) { add(CONFIG.sun.rising); add(CONFIG.sun.setting); }
        for (i = 0; i < CONFIG.rooms.length; i++) {
            var r = CONFIG.rooms[i];
            add(r.temp); add(r.humidity); add(r.humidifier); add(r.water); add(r.climate);
        }
        for (i = 0; i < CONFIG.toggles.length; i++) add(CONFIG.toggles[i].entity);
        return list;
    }

    function btnHtml(ent, act, label, cls) {
        return '<div class="btn off ' + (cls || '') + '" data-ent="' + esc(ent) +
               '" data-act="' + act + '">' + label + '</div>';
    }

    function buildRoom(r, i) {
        var side = (i === 0) ? 'left' : 'right';
        var h = '';
        h += '<div class="roomTitle">' + esc(r.title) + '</div>';
        h += '<div class="sensors">';
        h += '<span class="s">室温 <span id="t' + i + '">--</span>&deg;C</span>';
        h += '<span class="s">湿度 <span id="h' + i + '">--</span>%</span>';
        h += '</div>';

        // 加湿器
        h += '<div class="card">';
        h += '<div class="cardHead"><span class="name">加湿器</span><span class="sub" id="hw' + i + '"></span></div>';
        h += '<div class="cardVal"><span id="hv' + i + '">--</span><span class="u">%</span>' +
             '<span class="cur" id="hc' + i + '"></span></div>';
        h += '<div class="btns">' + btnHtml(r.humidifier, 'hum-dec', '-', 'sym') +
             btnHtml(r.humidifier, 'toggle', '开', 'pow') +
             btnHtml(r.humidifier, 'hum-inc', '+', 'sym') + '</div>';
        h += '</div>';

        // 空调
        h += '<div class="card">';
        h += '<div class="cardHead"><span class="name">空调</span><span class="sub" id="cm' + i + '"></span></div>';
        h += '<div class="cardVal"><span id="cv' + i + '">--</span><span class="u">&deg;C</span>' +
             '<span class="cur" id="cc' + i + '"></span></div>';
        h += '<div class="btns">' + btnHtml(r.climate, 'cli-dec', '-', 'sym') +
             btnHtml(r.climate, 'toggle', '开', 'pow') +
             btnHtml(r.climate, 'cli-inc', '+', 'sym') + '</div>';
        h += '</div>';

        return '<div class="room ' + side + '">' + h + '</div>';
    }

    function build() {
        var rooms = $('rooms'), bottom = $('bottom'), i, h;
        h = '';
        for (i = 0; i < CONFIG.rooms.length; i++) h += buildRoom(CONFIG.rooms[i], i);
        rooms.innerHTML = h;

        h = '';
        for (i = 0; i < CONFIG.toggles.length; i++) {
            var t = CONFIG.toggles[i];
            h += '<div class="tbtn off" data-ent="' + esc(t.entity) + '" data-act="toggle">' +
                 esc(t.label) + '</div>';
        }
        bottom.innerHTML = h;

        if (!CONFIG.rooms.length && !CONFIG.toggles.length) $('empty').style.display = 'block';
    }

    /* ---------------- 渲染 ---------------- */

    var WX = {
        'sunny': '晴', 'clear-night': '晴', 'cloudy': '多云', 'partlycloudy': '局部多云',
        'rainy': '雨', 'pouring': '大雨', 'snowy': '雪', 'snowy-rainy': '雨夹雪',
        'fog': '雾', 'hazy': '霾', 'windy': '大风', 'windy-variant': '大风',
        'lightning': '雷阵雨', 'lightning-rainy': '雷阵雨', 'hail': '冰雹', 'exceptional': '异常'
    };
    var MODE = {
        'off': '关闭', 'heat': '制热', 'cool': '制冷', 'heat_cool': '自动',
        'auto': '自动', 'dry': '除湿', 'fan_only': '送风'
    };
    var WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

    function two(n) { return n < 10 ? '0' + n : '' + n; }

    // 日出日落：sensor.sun_next_rising / next_setting 的状态是 ISO 时间串
    function sunTime(id) {
        var s = refVal(id);
        if (!s || s === 'unavailable' || s === 'unknown') return null;
        try {
            var d = shiftDate(new Date(s));
            if (isNaN(d.getTime())) return null;
            return two(dHours(d)) + ':' + two(dMins(d));
        } catch (e) { return null; }
    }

    function sunText() {
        var c = CONFIG.sun || {};
        var r = c.rising ? sunTime(c.rising) : null;
        var s = c.setting ? sunTime(c.setting) : null;
        if (!r && !s) return '&nbsp;';
        return (r ? '日出 ' + r : '') + (r && s ? '&nbsp;&nbsp;&nbsp;' : '') + (s ? '日落 ' + s : '');
    }

    // Kindle 没联网校对时系统时钟是 UTC，靠 config 里的 tzOffsetMinutes 补时区
    var USE_TZ = (CONFIG.tzOffsetMinutes != null);
    function shiftDate(d) {
        if (!USE_TZ) return d;
        return new Date(d.getTime() + CONFIG.tzOffsetMinutes * 60000);
    }
    function dHours(d) { return USE_TZ ? d.getUTCHours() : d.getHours(); }
    function dMins(d) { return USE_TZ ? d.getUTCMinutes() : d.getMinutes(); }
    function dMon(d) { return USE_TZ ? d.getUTCMonth() : d.getMonth(); }
    function dDay(d) { return USE_TZ ? d.getUTCDate() : d.getDate(); }
    function dDow(d) { return USE_TZ ? d.getUTCDay() : d.getDay(); }

    function renderClock() {
        var d = shiftDate(new Date());
        var m = two(dHours(d)) + ':' + two(dMins(d));
        if (m !== lastMinute) {
            lastMinute = m;
            $('time').innerHTML = m;
            $('date').innerHTML = (dMon(d) + 1) + '月' + dDay(d) + '日 ' + WD[dDow(d)];
            if ($('sun')) $('sun').innerHTML = sunText();
        }
    }

    function renderWeather() {
        var id = CONFIG.weather, t = null, desc = '';
        if (id && st(id)) {
            var o = st(id);
            desc = WX[o.s] || (o.s || '');
            t = o.a ? o.a.temperature : null;
        }
        var ot = refVal(CONFIG.outdoorTemp);
        if (ot != null) t = ot;
        $('wxTemp').innerHTML = t == null ? '--' : num(t, 1);
        $('wxDesc').innerHTML = esc(desc) + (wsOk ? '' : ' (离线·' + esc(netStatus) + ')');
    }

    function renderRoom(r, i) {
        $('t' + i).innerHTML = r.temp ? num(refVal(r.temp), 1) : '--';
        $('h' + i).innerHTML = r.humidity ? num(refVal(r.humidity), 0) : '--';

        // 加湿器
        var target = attr(r.humidifier, 'humidity');
        target = eff(r.humidifier, 'humidity', target);
        var curH = attr(r.humidifier, 'current_humidity');
        if (curH == null && r.humidity) curH = refVal(r.humidity);
        $('hv' + i).innerHTML = target == null ? '--' : num(target, 0);
        $('hc' + i).innerHTML = curH == null ? '' : ('当前 ' + num(curH, 0) + '%');
        var waterTxt = '';
        if (r.water) { var wv = refVal(r.water); if (wv != null) waterTxt = '水量 ' + num(wv, 0); }
        $('hw' + i).innerHTML = waterTxt;

        // 空调
        var cT = attr(r.climate, 'temperature');
        cT = eff(r.climate, 'temperature', cT);
        var cCur = attr(r.climate, 'current_temperature');
        $('cv' + i).innerHTML = cT == null ? '--' : num(cT, 1);
        $('cc' + i).innerHTML = cCur == null ? '' : ('室温 ' + num(cCur, 1) + '&deg;');
        var mode = st(r.climate) ? st(r.climate).s : '';
        $('cm' + i).innerHTML = MODE[mode] || mode || '';

        paintButtons();
    }

    function paintButtons() {
        var all = document.getElementsByTagName('div');
        for (var i = 0; i < all.length; i++) {
            var d = all[i];
            if (!d.getAttribute) continue;
            var act = d.getAttribute('data-act');
            if (act !== 'toggle') continue;
            var ent = d.getAttribute('data-ent');
            var cn = d.className;
            var base = (cn.indexOf('tbtn') >= 0) ? 'tbtn' : 'btn';
            var extra = '';
            if (cn.indexOf('sym') >= 0) extra += ' sym';
            if (cn.indexOf('pow') >= 0) extra += ' pow';
            d.className = base + extra + ' ' + (isWait(ent) ? 'wait' : (isOn(ent) ? 'on' : 'off'));
        }
    }

    function render() {
        renderClock();
        renderWeather();
        for (var i = 0; i < CONFIG.rooms.length; i++) renderRoom(CONFIG.rooms[i], i);
    }

    /* ---------------- 网络 ---------------- */

    var wsOk = false;
    var netStatus = '连接中';

    // 先用一个普通 HTTP 请求探路：能拿到 401 说明网络通、只是 WS 的问题
    function probe() {
        try {
            var x = new XMLHttpRequest();
            var base = WS_URL.replace(/^ws/, 'http').replace(/\/\?.*$/, '/');
            x.open('GET', base, true);
            x.onreadystatechange = function () {
                if (x.readyState !== 4) return;
                netStatus = (x.status === 0) ? '网络不通' : ('HTTP' + x.status);
                render();
            };
            x.onerror = function () { netStatus = '网络不通'; render(); };
            x.send();
        } catch (e) { netStatus = 'XHR不可用'; }
    }

    function call(domain, service, entityId, data) {
        if (!ws || ws.readyState !== 1) return false;
        ws.send(JSON.stringify({
            type: 'call_service',
            domain: domain,
            service: service,
            entityId: entityId,
            data: data || {}
        }));
        return true;
    }

    function handle(msg) {
        if (msg.type === 'state_change' && msg.states) {
            for (var id in msg.states) {
                if (!msg.states.hasOwnProperty(id)) continue;
                var s = msg.states[id];
                if (!s) continue;
                if (s['+']) s = s['+'];
                var old = S[id] || { s: null, a: {} };
                S[id] = { s: (s.s !== undefined ? s.s : old.s), a: (s.a !== undefined ? s.a : old.a) };
                delete pending[id];
            }
            render();
        }
    }

    // 2011 年的 URL 解析器遇到 ws://host:port?query（没有路径）会解析失败，这里强制补一个 /
    var WS_URL = (function () {
        var u = String(CONFIG.wsUrl || '');
        return u.replace(/^(wss?:\/\/[^\/?#]+)([?#])/, '$1/$2');
    })();

    function connect() {
        try {
            ws = new WebSocket(WS_URL);
        } catch (e) {
            schedule();
            return;
        }
        ws.onopen = function () {
            retry = 0;
            wsOk = true;
            ws.send(JSON.stringify({
                type: 'init',
                subscribeEntities: collectEntities(),
                subscribeEvents: []
            }));
            render();
        };
        ws.onmessage = function (ev) {
            var m = null;
            try { m = JSON.parse(ev.data); } catch (e) { return; }
            if (m) handle(m);
        };
        ws.onclose = function (e) {
            wsOk = false;
            netStatus = '断' + (e && e.code ? e.code : '?');
            render();
            schedule();
        };
        ws.onerror = function () {
            try { ws.close(); } catch (e) {}
        };
    }

    function schedule() {
        retry = Math.min(retry + 1, 6);
        var d = 2000 * retry;
        var dead = ws;
        ws = null;
        if (dead) {
            try { dead.onclose = null; dead.onerror = null; dead.close(); } catch (e) {}
        }
        setTimeout(function () {
            if (!ws) connect();
        }, d);
    }

    /* ---------------- 交互 ---------------- */

    function pickTarget(e) {
        var t = e.target || e.srcElement;
        while (t && t.nodeType === 1) {
            if (t.getAttribute && t.getAttribute('data-act')) return t;
            t = t.parentNode;
        }
        return null;
    }

    function onClick(e) {
        var el = pickTarget(e);
        if (!el) return;
        var act = el.getAttribute('data-act');
        var ent = el.getAttribute('data-ent');
        if (!ent) return;

        var now = Date.now();
        var p = pending[ent];

        if (act === 'toggle') {
            var next = !isOn(ent);
            if (p && now < p.until) next = !(p.state === 'on');
            pending[ent] = { until: now + 4000, state: next ? 'on' : 'off' };
            call('homeassistant', 'toggle', ent);
            paintButtons();
            return;
        }

        if (act === 'hum-dec' || act === 'hum-inc') {
            var cur = attr(ent, 'humidity');
            if (cur == null) cur = 50;
            if (p && p.data && p.data.humidity !== undefined && now < p.until) cur = p.data.humidity;
            var v = parseFloat(cur) + (act === 'hum-inc' ? CONFIG.humidifierStep : -CONFIG.humidifierStep);
            // 用设备自己的上下限（米家加湿器是 40–70，硬写 0–100 会被 HA 拒掉）
            var lo = attr(ent, 'min_humidity'), hi = attr(ent, 'max_humidity');
            if (lo == null) lo = 0;
            if (hi == null) hi = 100;
            v = Math.max(lo, Math.min(hi, Math.round(v)));
            pending[ent] = { until: now + 4000, data: { humidity: v } };
            call('humidifier', 'set_humidity', ent, { humidity: v });
            render();
            return;
        }

        if (act === 'cli-dec' || act === 'cli-inc') {
            var ct = attr(ent, 'temperature');
            if (ct == null) ct = 24;
            if (p && p.data && p.data.temperature !== undefined && now < p.until) ct = p.data.temperature;
            var nv = parseFloat(ct) + (act === 'cli-inc' ? CONFIG.climateStep : -CONFIG.climateStep);
            nv = Math.max(5, Math.min(35, Math.round(nv * 2) / 2));
            pending[ent] = { until: now + 4000, data: { temperature: nv } };
            call('climate', 'set_temperature', ent, { temperature: nv });
            render();
            return;
        }
    }

    /* ---------------- 残影清除 ---------------- */

    function ghostFlush() {
        var f = $('flash');
        f.style.display = 'block';
        setTimeout(function () { f.style.display = 'none'; }, 380);
    }

    /* ---------------- 启动 ---------------- */

    function boot() {
        if (!CONFIG || !CONFIG.rooms) {
            $('err').style.display = 'block';
            $('err').innerHTML = 'config.js 没加载成功';
            return;
        }
        build();
        render();
        probe();
        connect();

        // 心跳：代理端 21 秒收不到 ping 就会断开
        pingTimer = setInterval(function () {
            if (ws && ws.readyState === 1) {
                try { ws.send('ping'); } catch (e) {}
            }
        }, 10000);

        setInterval(renderClock, 1000);

        var m = parseInt(CONFIG.ghostFlushMinutes, 10);
        if (m > 0) setInterval(ghostFlush, m * 60000);

        // 每分钟重绘一次（时间/天气兜底），避免长时间不刷新导致状态过期
        setInterval(render, 60000);

        $('rooms').onclick = onClick;
        $('bottom').onclick = onClick;
    }

    if (document.readyState === 'complete' || document.readyState === 'interactive') {
        setTimeout(boot, 0);
    } else {
        document.addEventListener('DOMContentLoaded', boot, false);
    }
})();

