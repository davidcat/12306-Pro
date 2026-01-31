// ==UserScript==
// @name         12306 抢票专家 Pro
// @namespace    https://kyfw.12306.cn/
// @version      2.0.0
// @description  基于浏览器原生 API 的 12306 抢票助手，全自动查票、过滤、选人、提交、提醒，极致秒杀体验。
// @author       Anonymous
// @match        *://kyfw.12306.cn/otn/leftTicket/init*
// @match        *://kyfw.12306.cn/otn/confirmPassenger/init*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addStyle
// @grant        GM_notification
// @grant        GM_xmlhttpRequest
// @license      MIT
// ==/UserScript==

(function () {
    'use strict';

    // --- 设计系统 ---
    GM_addStyle(`
        :root {
            --tf-primary: #3498db;
            --tf-success: #2ecc71;
            --tf-danger: #e74c3c;
            --tf-bg: rgba(26, 26, 26, 0.95);
            --tf-text: #ecf0f1;
            --tf-border: rgba(255, 255, 255, 0.1);
        }
        #tf-root {
            position: fixed; top: 100px; left: 20px; width: 300px;
            background: var(--tf-bg); color: var(--tf-text); padding: 0; z-index: 2147483647;
            border-radius: 12px; box-shadow: 0 10px 40px rgba(0,0,0,0.6);
            border: 1px solid var(--tf-border); backdrop-filter: blur(10px);
            font-family: "Inter", "Microsoft YaHei", sans-serif; overflow: hidden;
            transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        }
        .tf-header {
            background: linear-gradient(135deg, #1e3c72, #2a5298); padding: 15px;
            cursor: move; display: flex; justify-content: space-between; align-items: center;
            user-select: none; border-bottom: 1px solid var(--tf-border);
        }
        .tf-header h3 { margin: 0; font-size: 15px; font-weight: 600; letter-spacing: 0.5px; }
        .tf-body { padding: 20px; }
        .tf-body.minimized { display: none; }
        .tf-field { margin-bottom: 15px; }
        .tf-label { font-size: 11px; font-weight: bold; color: #95a5a6; text-transform: uppercase; margin-bottom: 6px; display: block; }
        .tf-input {
            width: 100%; background: rgba(255, 255, 255, 0.05); border: 1px solid var(--tf-border);
            border-radius: 6px; padding: 8px 10px; color: white; font-size: 13px; outline: none;
            transition: border-color 0.2s; box-sizing: border-box;
        }
        .tf-input:focus { border-color: var(--tf-primary); background: rgba(255, 255, 255, 0.1); }
        .tf-row { display: flex; gap: 10px; }
        .tf-btn {
            width: 100%; padding: 12px; border-radius: 8px; border: none;
            font-weight: bold; cursor: pointer; font-size: 14px;
            transition: all 0.2s; display: flex; align-items: center; justify-content: center; gap: 8px;
        }
        #tf-main-btn { background: var(--tf-success); color: white; margin-top: 10px; }
        #tf-main-btn:hover { filter: brightness(1.1); transform: translateY(-1px); }
        #tf-main-btn.active { background: var(--tf-danger); }
        #tf-minimize { cursor: pointer; padding: 5px; opacity: 0.7; transition: opacity 0.2s; }
        #tf-minimize:hover { opacity: 1; }
        .tf-status-bar {
            padding: 10px 15px; background: rgba(0,0,0,0.2); font-size: 11px;
            border-top: 1px solid var(--tf-border); display: flex; justify-content: space-between;
        }
    `);

    // --- 状态与配置 ---
    const DB = {
        save: (key, val) => GM_setValue(key, val),
        load: (key, def) => GM_getValue(key, def),
    };

    const STATE = {
        isRunning: DB.load('tf_active', false),
        config: {
            trains: DB.load('tf_trains', ''),
            passengers: DB.load('tf_passengers', ''),
            seat: DB.load('tf_seat', 'ZE_'),
            startH: parseInt(DB.load('tf_start_h', '0')),
            endH: parseInt(DB.load('tf_end_h', '24')),
            pushUrl: DB.load('tf_push_url', ''),
        }
    };

    // --- 提醒核心 ---
    function notify(text) {
        // 音频提醒
        const audio = new (window.AudioContext || window.webkitAudioContext)();
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        osc.connect(gain); gain.connect(audio.destination);
        osc.frequency.setTargetAtTime(880, audio.currentTime, 0.1);
        osc.start(); setTimeout(() => osc.stop(), 2000);

        // 桌面通知
        GM_notification({ title: '✅ 抢票专家：任务完成', text, timeout: 0 });

        // HTTP 推送
        if (STATE.config.pushUrl) {
            const url = STATE.config.pushUrl.includes('?') ? `${STATE.config.pushUrl}&text=${encodeURIComponent(text)}` : `${STATE.config.pushUrl}/${encodeURIComponent(text)}`;
            GM_xmlhttpRequest({ method: 'GET', url });
        }
    }

    // --- UI 渲染 ---
    function render() {
        if (document.getElementById('tf-root')) return;
        const root = document.createElement('div');
        root.id = 'tf-root';
        const pos = DB.load('tf_pos', { top: '80px', left: '20px' });
        root.style.top = pos.top; root.style.left = pos.left;

        root.innerHTML = `
            <div class="tf-header" id="tf-handle">
                <h3>🚄 12306 抢票专家 PRO</h3>
                <div id="tf-minimize">[_]</div>
            </div>
            <div class="tf-body" id="tf-body">
                <div class="tf-field">
                    <span class="tf-label">发车时段 (Hour 0-24)</span>
                    <div class="tf-row">
                        <input type="number" id="tf-i-start" class="tf-input" value="${STATE.config.startH}">
                        <input type="number" id="tf-i-end" class="tf-input" value="${STATE.config.endH}">
                    </div>
                </div>
                <div class="tf-field">
                    <span class="tf-label">黑名单/白名单车次 (用逗号隔开)</span>
                    <input type="text" id="tf-i-trains" class="tf-input" placeholder="留空则监控所有车次" value="${STATE.config.trains}">
                </div>
                <div class="tf-field">
                    <span class="tf-label">乘车人姓名 (精准匹配)</span>
                    <input type="text" id="tf-i-pass" class="tf-input" placeholder="例如: 张三,李四" value="${STATE.config.passengers}">
                </div>
                <div class="tf-field">
                    <span class="tf-label">推送端 URL (Bark/Server酱)</span>
                    <input type="text" id="tf-i-push" class="tf-input" placeholder="https://api.day.app/..." value="${STATE.config.pushUrl}">
                </div>
                <button id="tf-main-btn" class="tf-btn ${STATE.isRunning ? 'active' : ''}">
                    ${STATE.isRunning ? '🛑 停止运行' : '� 启动秒杀'}
                </button>
            </div>
            <div class="tf-status-bar">
                <span>VER 2.0.0</span>
                <span id="tf-status-text">状态: ${STATE.isRunning ? '监控中' : '待机'}</span>
            </div>
        `;
        document.body.appendChild(root);

        // 事件绑定
        document.getElementById('tf-main-btn').onclick = () => {
            DB.save('tf_active', !STATE.isRunning);
            DB.save('tf_trains', document.getElementById('tf-i-trains').value);
            DB.save('tf_passengers', document.getElementById('tf-i-pass').value);
            DB.save('tf_start_h', document.getElementById('tf-i-start').value);
            DB.save('tf_end_h', document.getElementById('tf-i-end').value);
            DB.save('tf_push_url', document.getElementById('tf-i-push').value);
            location.reload();
        };

        const minBtn = document.getElementById('tf-minimize');
        minBtn.onclick = () => {
            const body = document.getElementById('tf-body');
            const isMin = body.classList.toggle('minimized');
            minBtn.innerText = isMin ? '[+]' : '[_]';
        };

        // 拖动逻辑
        let isDrag = false, offset = { x: 0, y: 0 };
        const handle = document.getElementById('tf-handle');
        handle.onmousedown = (e) => { isDrag = true; offset.x = e.clientX - root.offsetLeft; offset.y = e.clientY - root.offsetTop; };
        document.onmousemove = (e) => { if (isDrag) { root.style.left = (e.clientX - offset.x) + 'px'; root.style.top = (e.clientY - offset.y) + 'px'; } };
        document.onmouseup = () => { if (isDrag) { isDrag = false; DB.save('tf_pos', { top: root.style.top, left: root.style.left }); } };

        if (STATE.isRunning) {
            if (location.href.includes('leftTicket/init')) doQuery();
            if (location.href.includes('confirmPassenger/init')) doConfirm();
        }
    }

    // --- 查票引擎 ---
    function doQuery() {
        const query = () => {
            if (!STATE.isRunning) return;
            const btn = document.getElementById('query_ticket');
            if (btn) {
                btn.click();
                setTimeout(() => {
                    const { trains, startH, endH, seat } = STATE.config;
                    const list = trains.toUpperCase().split(',').filter(t => t.trim());
                    const rows = document.querySelectorAll('#queryLeftTable tr[id^="ticket_"]');

                    for (let row of rows) {
                        const tNum = row.querySelector('.train .number').innerText.trim();
                        if (list.length && !list.includes(tNum)) continue;

                        const tTime = parseInt(row.querySelector('.cds strong:nth-child(1)').innerText.split(':')[0]);
                        if (tTime < startH || tTime >= endH) continue;

                        const seatTd = row.querySelector(`td[id^="${seat}"]`);
                        if (seatTd && !['无', '*', '--'].includes(seatTd.innerText)) {
                            row.querySelector('a.btn72').click();
                            return;
                        }
                    }
                    setTimeout(query, 2000 + Math.random() * 500);
                }, 800);
            }
        };
        query();
    }

    // --- 下单引擎 ---
    function doConfirm() {
        const passengers = STATE.config.passengers.split(',').map(n => n.trim()).filter(n => n);
        const timer = setInterval(() => {
            const labels = document.querySelectorAll('#normal_passenger_id li label');
            if (labels.length > 0) {
                let hitCount = 0;
                labels.forEach(l => {
                    if (passengers.includes(l.innerText.trim())) {
                        const cb = l.previousElementSibling;
                        if (cb && !cb.checked) cb.click();
                        hitCount++;
                    }
                });

                if (hitCount >= passengers.length || (passengers.length === 0 && hitCount > 0)) {
                    clearInterval(timer);
                    const sub = document.getElementById('submitOrder_id');
                    if (sub) {
                        sub.click();
                        const finalTimer = setInterval(() => {
                            const ok = document.getElementById('qr_submit_id');
                            if (ok && ok.offsetParent) {
                                ok.click();
                                clearInterval(finalTimer);
                                notify(`成功为 [${passengers.join(',')}] 抢到车票，请在15分钟内支付！`);
                            }
                        }, 200);
                    }
                }
            }
        }, 300);
    }

    window.addEventListener('load', () => setTimeout(render, 1000));
})();
