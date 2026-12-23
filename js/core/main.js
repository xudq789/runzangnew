// ============ 【支付宝支付回调处理模块】 ============
const AlipayCallbackHandler = {
    checkBackendCallback() {
        const urlParams = new URLSearchParams(window.location.search);
        console.log('🔍 检查URL参数:', window.location.search);
        console.log('🔍 所有参数:', Array.from(urlParams.entries()));
        
        const paymentSuccess = urlParams.get('payment_success');
        const orderId = urlParams.get('order_id');
        const verified = urlParams.get('verified');
        const amount = urlParams.get('amount');
        // 回跳地址自带解锁凭证：换了浏览器上下文（支付宝内置浏览器、换设备）也得带回去
        const unlockToken = urlParams.get('unlock_token') || urlParams.get('token');

        console.log('🔍 解析参数:', { paymentSuccess, orderId, verified, amount, hasToken: !!unlockToken });
        
        // Handle payment failure
        const paymentStatus = urlParams.get('payment_status');
        if (paymentStatus === 'failed') {
            console.error('❌ 支付失败或订单无效');
            this.cleanUrlParams();
            setTimeout(() => {
                alert('支付失败或订单无效，请重新下单');
            }, 500);
            return null;
        }
        
        if (paymentSuccess === 'true' && orderId) {
            console.log('✅ 检测到支付回调:', { orderId, amount, verified });
            const paymentData = {
                orderId,
                amount,
                verified: verified === 'true',
                backendVerified: verified === 'true',
                token: this._keptToken(orderId, unlockToken),
                timestamp: new Date().toISOString()
            };
            localStorage.setItem('alipay_payment_data', JSON.stringify(paymentData));
            console.log('支付回调已保存，待服务端验证');
            this.cleanUrlParams();
            return orderId;
        }
        
        if (paymentStatus === 'waiting' && orderId) {
            console.log('⏳ 检测到支付等待状态:', orderId);
            const paymentData = {
                orderId,
                amount: null,
                verified: false,
                backendVerified: false,
                waiting: true,
                token: this._keptToken(orderId, unlockToken),
                timestamp: new Date().toISOString()
            };
            localStorage.setItem('alipay_payment_data', JSON.stringify(paymentData));
            this.cleanUrlParams();
            return orderId;
        }
        return null;
    },

    // URL 没带凭证时（旧链接、半路改道）退回本单在下单页存下的那份，别的订单的不认
    _keptToken(orderId, fromUrl) {
        if (fromUrl) return fromUrl;
        try {
            const saved = JSON.parse(localStorage.getItem('alipay_payment_data') || 'null');
            if (saved && String(saved.orderId) === String(orderId)) return saved.token || '';
        } catch (e) {}
        return '';
    },
    
    cleanUrlParams() {
        try {
            if (window.history.replaceState) {
                const cleanUrl = window.location.pathname + window.location.hash;
                window.history.replaceState({}, document.title, cleanUrl);
                console.log('URL参数已清理');
            }
        } catch (error) {
            console.log('URL清理失败:', error);
        }
    }
};

// ============ 【支付状态管理器】 ============
const PaymentManager = {
    async initPaymentCheck() {
        console.log('🔍 初始化支付状态检查...');
        const orderIdFromCallback = AlipayCallbackHandler.checkBackendCallback();
        if (orderIdFromCallback) {
            const paymentData = this.getPaymentData();
            if (paymentData && paymentData.backendVerified) {
                console.log('✅ 后端已验证，直接解锁:', orderIdFromCallback);
                await this.unlockContent(orderIdFromCallback);
                return;
            }
            if (paymentData && paymentData.waiting) {
                console.log('⏳ 支付等待中，开始轮询:', orderIdFromCallback);
                this.waitForPaymentNonBlocking(orderIdFromCallback);
                return;
            } else {
                console.log('发现支付回调，向服务端验证:', orderIdFromCallback);
                await this.verifyAndUnlock(orderIdFromCallback);
            }
            return;
        }
        await this.checkSavedPayment();
    },
    
    async checkSavedPayment() {
        try {
            const paymentData = this.getPaymentData();
            if (!paymentData) {
                console.log('没有找到已保存的支付数据');
                return;
            }
            console.log('找到已保存的支付数据:', paymentData.orderId);
            const verified = await this.verifyPaymentStatus(paymentData.orderId);
            if (verified) {
                await this.unlockContent(paymentData.orderId);
            }
        } catch (error) {
            console.error('检查支付状态失败:', error);
        }
    },
    
    getPaymentData() {
        try {
            const data = localStorage.getItem('alipay_payment_data');
            return data ? JSON.parse(data) : null;
        } catch (error) {
            console.error('解析支付数据失败:', error);
            return null;
        }
    },

    // 第一层兜底：本浏览器已解锁过的订单单独记一条索引（按订单号去重、留最近 20 条），
    // 与 last_*（本次测算结果）分开存——重新测算只覆盖 last_*，不冲掉这份已购清单。
    getPaidOrders() {
        try {
            const list = JSON.parse(localStorage.getItem('rz_paid_orders') || '[]');
            return Array.isArray(list) ? list : [];
        } catch (e) {
            return [];
        }
    },

    rememberPaidOrder(info) {
        if (!info || !info.orderId) return;
        try {
            const list = this.getPaidOrders().filter(o => String(o.orderId) !== String(info.orderId));
            list.unshift({
                orderId: info.orderId,
                outTradeNo: info.outTradeNo || '',
                token: info.token || '',
                service: info.service || '',
                at: info.at || Date.now()
            });
            localStorage.setItem('rz_paid_orders', JSON.stringify(list.slice(0, 20)));
            renderPaidOrdersBar();
        } catch (e) {
            console.warn('已购订单落盘失败:', e);
        }
    },

    // 第一层：点顶部「已购报告」直接按订单存下的凭证重新取正文；
    // 强制用服务端报告包重建页面（本地 last_* 可能是另一份，不认）。
    async viewPaidOrder(orderId) {
        const rec = this.getPaidOrders().find(o => String(o.orderId) === String(orderId));
        if (!rec) return false;
        try {
            const resp = await fetch(API_CONFIG.BACKEND_URL + '/api/payment/unlock/' + orderId, {
                headers: { 'X-Unlock-Token': rec.token || '' }
            });
            const r = await resp.json();
            if (!r.success || !r.data) {
                alert(r.message || '报告取回失败，可到页脚「找回已购报告」再试');
                return false;
            }
            this._unlockBundle = r.data.bundle || null;
            STATE.paidDetail = r.data.paidDetail || '';
            STATE.isPaymentUnlocked = true;
            STATE.isDownloadLocked = false;
            STATE.currentOrderId = r.data.orderId || orderId;
            localStorage.setItem('last_paid_detail', STATE.paidDetail);
            const restored = await this.restoreAnalysis(true);
            if (restored) {
                this.updateUIAfterPayment();
                const sec = document.getElementById('analysis-result-section');
                if (sec) sec.scrollIntoView({ behavior: 'smooth' });
            }
            return restored;
        } catch (e) {
            console.error('查看已购报告失败:', e);
            alert('网络异常，报告没取回，请稍后再试');
            return false;
        }
    },

    // 解锁凭证只认本单的：status 接口凭它才下发报告地址，unlock 接口凭它才回付费正文
    tokenFor(orderId) {
        const d = this.getPaymentData();
        if (!d) return '';
        if (orderId !== undefined && orderId !== null && String(d.orderId) !== String(orderId)) return '';
        // 改动上线前建的历史单没有 token，后端把那批单的商户订单号当凭证，回退一份照旧能解锁
        return d.token || d.outTradeNo || '';
    },
    
    async verifyPaymentStatus(orderId) {
        try {
            console.log('🔐 验证支付状态，订单号:', orderId);
            const response = await fetch(API_CONFIG.BACKEND_URL + '/api/payment/status/' + orderId +
                '?token=' + encodeURIComponent(this.tokenFor(orderId)));
            const result = await response.json();
            console.log('支付状态响应:', result);
            if (result.success && result.data.status === 'paid') {
                console.log('✅ 支付验证成功');
                const paymentData = this.getPaymentData() || {};
                paymentData.verified = true;
                paymentData.verifiedAt = new Date().toISOString();
                localStorage.setItem('alipay_payment_data', JSON.stringify(paymentData));
                return true;
            }
            return false;
        } catch (error) {
            console.error('支付验证失败:', error);
            return false;
        }
    },
    
    async verifyAndUnlock(orderId) {
        try {
            const verified = await this.verifyPaymentStatus(orderId);
            if (verified) {
                await this.unlockContent(orderId);
                return true;
            }
            return false;
        } catch (error) {
            console.error('验证并解锁失败:', error);
            return false;
        }
    },
    
    async waitForPayment(orderId) {
        console.log('⏳ 开始轮询支付状态，订单:', orderId);
        const maxAttempts = 45;
        const interval = 2000;

        for (let i = 0; i < maxAttempts; i++) {
            try {
                const verified = await this.verifyPaymentStatus(orderId);
                if (verified) {
                    console.log('✅ 轮询确认支付成功，订单:', orderId);
                    const paymentData = this.getPaymentData() || {};
                    paymentData.verified = true;
                    paymentData.waiting = false;
                    localStorage.setItem('alipay_payment_data', JSON.stringify(paymentData));
                    await this.unlockContent(orderId);
                    return true;
                }
                console.log(`⏳ 轮询 ${i + 1}/${maxAttempts}，等待支付确认...`);
            } catch (error) {
                console.error('轮询支付状态失败:', error);
            }
            await new Promise(resolve => setTimeout(resolve, interval));
        }
        
        console.log('⏰ 轮询超时，支付未被确认');
        return false;
    },
    
    waitForPaymentNonBlocking(orderId) {
        console.log('⏳ 后台轮询支付状态（非阻塞）, 订单:', orderId);
        let attempts = 0;
        const maxAttempts = 45;
        const interval = 2000;
        
        const poll = async () => {
            if (attempts >= maxAttempts) {
                console.log('⏰ 后台轮询超时');
                return;
            }
            attempts++;
            try {
                const verified = await this.verifyPaymentStatus(orderId);
                if (verified) {
                    console.log('✅ 后台轮询确认支付成功:', orderId);
                    const paymentData = this.getPaymentData() || {};
                    paymentData.verified = true;
                    paymentData.waiting = false;
                    localStorage.setItem('alipay_payment_data', JSON.stringify(paymentData));
                    await this.unlockContent(orderId);
                    return;
                }
            } catch (error) {
                console.error('后台轮询支付状态失败:', error);
            }
            setTimeout(poll, interval);
        };
        
        setTimeout(poll, interval);
    },
    
    async unlockContent(orderId) {
        console.log('🔓 开始解锁内容，订单:', orderId);
        STATE.isPaymentUnlocked = true;
        STATE.isDownloadLocked = false;
        STATE.currentOrderId = orderId;
        
        try {
            const resp = await fetch(`${API_CONFIG.BACKEND_URL}/api/payment/unlock/${orderId}`, {
                headers: { 'X-Unlock-Token': this.tokenFor(orderId) }
            });
            const unlockResult = await resp.json();
            if (unlockResult.success && unlockResult.data.verified) {
                STATE.paidDetail = unlockResult.data.paidDetail || '';
                this._unlockBundle = unlockResult.data.bundle || null;
                localStorage.setItem('last_paid_detail', STATE.paidDetail);
                this.rememberPaidOrder({
                    orderId: unlockResult.data.orderId || orderId,
                    outTradeNo: (this.getPaymentData() || {}).outTradeNo || '',
                    token: this.tokenFor(orderId),
                    service: unlockResult.data.serviceType || STATE.currentService
                });
                console.log('🔓 付费内容已获取，长度:', STATE.paidDetail.length,
                    '报告包:', this._unlockBundle ? '有' : '无');
            } else {
                this._unlockMessage = unlockResult.message || '';
                console.warn('⚠️ 解锁接口返回未验证:', unlockResult);
            }
            if (!STATE.paidDetail) {
                // 取不到正文时不能只留空章节让用户对着锁定框猜：明说并给处置入口
                const lockedText = document.getElementById('locked-analysis-text');
                if (lockedText) {
                    lockedText.innerHTML = '<div class="analysis-content" style="color:#b3362d;text-align:center;padding:20px;">支付已确认，但这份报告的正文暂时没取到。请刷新页面重试；仍未出现请联系客服微信：runzang888</div>';
                    lockedText.style.display = 'block';
                }
            }
        } catch (e) {
            console.error('解锁接口调用失败:', e);
        }
        
        try {
            console.log('🔓 调用 restoreAnalysis()...');
            const restored = await this.restoreAnalysis();
            console.log('🔓 restoreAnalysis() 返回:', restored);
            if (restored) {
                this.updateUIAfterPayment();
                this.showSuccessMessage();
                setTimeout(() => {
                    unlockDownloadButton();
                }, 300);
                setTimeout(() => {
                    const resultSection = document.getElementById('analysis-result-section');
                    if (resultSection) {
                        resultSection.scrollIntoView({ behavior: 'smooth' });
                    }
                }, 500);
            } else if (STATE.fullAnalysisResult) {
                console.log('但有当前分析结果，直接解锁');
                this.updateUIAfterPayment();
                this.showSuccessMessage();
            } else {
                // 重载解决不了缺数据：之前这里是 setTimeout(reload)，页面每次重载都重新走一遍
                // status+unlock 又仍然恢复不出报告，形成每 2 秒一次的死循环，客户付完款永远看不到内容。
                console.warn('⚠️ 报告数据既没有本地缓存也没有从解锁接口取回');
                try { localStorage.removeItem('alipay_payment_data'); } catch(e) {}
                const freeText = document.getElementById('free-analysis-text');
                if (freeText) {
                    // 凭证不在本机（换设备、清缓存、用别的浏览器打开过）时服务端只会回"凭证无效"，
                    // 这种情况刷新多少次都没用，话术要直接指路客服而不是让人重试。
                    const why = /凭证/.test(this._unlockMessage || '')
                        ? '这台设备上没有这笔订单的解锁凭证。'
                        : '';
                    freeText.innerHTML = '<div class="analysis-content" style="color:#b3362d;text-align:center;padding:24px;">' +
                        why + '支付已确认，但这份报告的数据没能取回。<br>请在下单时的同一浏览器刷新重试；仍未出现请联系客服微信：runzang888（订单号 ' + String(orderId).replace(/[&<>"']/g, '') + '）</div>';
                }
                showAnalysisResult();
                return;
            }

            const lockedOverlay = document.getElementById('locked-overlay');
            if (lockedOverlay) {
                lockedOverlay.style.display = 'none';
                console.log('✅ 锁定覆盖层已隐藏');
            }

            try { localStorage.removeItem('alipay_payment_data'); } catch(e) {}
        } catch (error) {
            console.error('解锁内容失败:', error);
            unlockDownloadButton();
        }
    },
    
    async restoreAnalysis(forceBundle) {
        console.log('📥 开始恢复分析结果...');
        try {
            let savedResult = localStorage.getItem('last_analysis_result');
            let savedService = localStorage.getItem('last_analysis_service');
            let savedUserData = localStorage.getItem('last_user_data');
            let savedFreeSummary = localStorage.getItem('last_free_summary');
            let savedPaidDetail = localStorage.getItem('last_paid_detail');
            let fromBundle = false;
            
            console.log('📥 localStorage数据检查:', {
                hasResult: !!savedResult,
                hasService: !!savedService,
                hasUserData: !!savedUserData,
                hasFreeSummary: !!savedFreeSummary,
                hasPaidDetail: !!savedPaidDetail,
                resultLength: savedResult ? savedResult.length : 0,
                freeSummaryLength: savedFreeSummary ? savedFreeSummary.length : 0,
                paidDetailLength: savedPaidDetail ? savedPaidDetail.length : 0
            });
            
            if (forceBundle || !savedResult || !savedService) {
                // 支付宝内置浏览器、换设备、清缓存这几类回跳环境本地什么都没有，
                // 只能用解锁接口带回的报告包把整页重建出来，否则客户付完款看不到报告。
                const b = this._unlockBundle;
                if (b && (b.paidDetail || b.polishedReport || b.freeSummary)) {
                    console.log('📦 本地无缓存，改用解锁报告包重建页面');
                    savedResult = b.polishedReport || b.paidDetail;
                    savedService = b.serviceType || '人生详批';
                    savedFreeSummary = b.freeSummary || '';
                    savedPaidDetail = b.paidDetail || '';
                    if (b.userData && Object.keys(b.userData).length) {
                        savedUserData = JSON.stringify(b.userData);
                    } else if (b.userName) {
                        savedUserData = JSON.stringify({ name: b.userName, gender: b.gender, birthText: b.birthText });
                    }
                    if (b.baziPan && Object.keys(b.baziPan).length) localStorage.setItem('last_bazi_data', JSON.stringify(b.baziPan));
                    if (Array.isArray(b.dayunPan) && b.dayunPan.length) localStorage.setItem('last_dayun_data', JSON.stringify(b.dayunPan));
                    fromBundle = true;
                }
            }

            if (!savedResult || !savedService) {
                console.log('❌ 没有保存的分析结果');
                return false;
            }

            if (fromBundle) {
                try {
                    localStorage.setItem('last_analysis_result', savedResult);
                    localStorage.setItem('last_analysis_service', savedService);
                    localStorage.setItem('last_free_summary', savedFreeSummary);
                    localStorage.setItem('last_paid_detail', savedPaidDetail);
                    if (savedUserData) localStorage.setItem('last_user_data', savedUserData);
                } catch (e) { console.warn('报告包落盘失败:', e); }
            }
            
            if (!SERVICES[savedService]) {
                console.warn('保存的服务已下架:', savedService, '回退到默认服务');
                savedService = '人生详批';
            }
            
            console.log('📥 从存储恢复分析结果...');
            console.log('保存的服务:', savedService, '当前服务:', STATE.currentService);
            
            STATE.fullAnalysisResult = savedResult;
            STATE.currentService = savedService;
            STATE.freeSummary = savedFreeSummary || '';
            STATE.paidDetail = savedPaidDetail || '';
            
            if (savedUserData) {
                try { STATE.userData = JSON.parse(savedUserData); } catch (e) { console.error('解析用户数据失败:', e); }
            }

            // 六爻问事：没有八字排盘/大运流年，按 cast 结果重建起卦信息 + 卦盘 + 免费/付费正文
            if (savedService === '六爻问事') {
                STATE.baziData = null;
                STATE.dayunData = null;
                try { updateServiceDisplay(savedService); } catch (e) { console.warn('updateServiceDisplay失败:', e); }
                try { displayPredictorInfo(); } catch (e) { console.warn('displayPredictorInfo失败:', e); }
                try { displayBaziPan(); } catch (e) { console.warn('displayBaziPan失败:', e); }
                const lyFreeText = document.getElementById('free-analysis-text');
                if (lyFreeText) {
                    if (STATE.freeSummary) {
                        lyFreeText.innerHTML = renderDeepSeekSection(STATE.freeSummary, 'free');
                    } else {
                        lyFreeText.innerHTML = '<div class="analysis-content" style="color: #999; text-align: center; padding: 20px;">暂无分析摘要</div>';
                    }
                    delete lyFreeText.dataset.paidAppended;
                }
                const lyLockedText = document.getElementById('locked-analysis-text');
                if (lyLockedText && STATE.paidDetail) {
                    lyLockedText.innerHTML = renderDeepSeekSection(STATE.paidDetail, 'paid');
                    lyLockedText.style.display = 'none';
                }
                const lyFreeBox = document.getElementById('free-content');
                if (lyFreeBox) lyFreeBox.style.display = '';
                const lyLockedBox = document.getElementById('locked-content');
                if (lyLockedBox) lyLockedBox.style.display = '';
                const lyDetailWrap = document.getElementById('liuyao-detail-wrap');
                if (lyDetailWrap) lyDetailWrap.style.display = 'none';
                showAnalysisResult();
                return true;
            }

            const savedBaziData = localStorage.getItem('last_bazi_data');
            if (savedBaziData) {
                try { STATE.baziData = JSON.parse(savedBaziData); } catch (e) { console.warn('解析baziData失败，尝试parseBaziData'); }
            }
            if (!STATE.baziData) {
                const parsedBaziData = parseBaziData(savedResult);
                STATE.baziData = parsedBaziData.userBazi;
            }
            console.log('📥 八字解析结果:', STATE.baziData ? '成功' : '失败（将跳过八字排盘显示）');
            
            const savedDayunData = localStorage.getItem('last_dayun_data');
            if (savedDayunData) {
                try { STATE.dayunData = JSON.parse(savedDayunData); } catch (e) { console.warn('解析dayunData失败:', e); }
            }
            
            const savedPartnerData = localStorage.getItem('last_partner_data');
            if (savedPartnerData) {
                try { STATE.partnerData = JSON.parse(savedPartnerData); } catch (e) { console.warn('解析partnerData失败:', e); }
            }
            
            const savedPartnerBaziData = localStorage.getItem('last_partner_bazi_data');
            if (savedPartnerBaziData) {
                try { STATE.partnerBaziData = JSON.parse(savedPartnerBaziData); } catch (e) { console.warn('解析partnerBaziData失败:', e); }
            }
            
            const savedPartnerDayunData = localStorage.getItem('last_partner_dayun_data');
            if (savedPartnerDayunData) {
                try { STATE.partnerDayunData = JSON.parse(savedPartnerDayunData); } catch (e) { console.warn('解析partnerDayunData失败:', e); }
            }
            
            try { updateServiceDisplay(savedService); } catch(e) { console.warn('updateServiceDisplay失败:', e); }
            try { displayPredictorInfo(); } catch(e) { console.warn('displayPredictorInfo失败:', e); }
            try { displayBaziPan(); } catch(e) { console.warn('displayBaziPan失败:', e); }
            
            if (STATE.dayunData) {
                try { displayDayunPan(STATE.dayunData); } catch(e) { console.warn('displayDayunPan失败:', e); }
                try { displayLiunianPan(STATE.dayunData); } catch(e) { console.warn('displayLiunianPan失败:', e); }
            }
            
            if (savedService === '八字合婚' && STATE.partnerBaziData) {
                try {
                    if (STATE.partnerDayunData) {
                        displayPartnerDayunPan(STATE.partnerDayunData);
                        displayPartnerLiunianPan(STATE.partnerDayunData);
                    }
                } catch(e) { console.warn('displayPartnerDayunPan失败:', e); }
            }
            
            const freeText = document.getElementById('free-analysis-text');
            if (freeText) {
                if (STATE.freeSummary) {
                    freeText.innerHTML = renderDeepSeekSection(STATE.freeSummary, 'free');
                } else {
                    freeText.innerHTML = '<div class="analysis-content" style="color: #999; text-align: center; padding: 20px;">暂无分析摘要</div>';
                }
            }
            
            const lockedText = document.getElementById('locked-analysis-text');
            if (lockedText) {
                if (STATE.paidDetail) {
                    lockedText.innerHTML = renderDeepSeekSection(STATE.paidDetail, 'paid');
                    lockedText.style.display = 'none';
                }
            }
            
            showAnalysisResult();
            
            console.log('✅ 分析结果恢复成功，服务类型:', savedService);
            return true;
        } catch (error) {
            console.error('恢复分析失败:', error);
            return false;
        }
    },
    
    updateUIAfterPayment() {
        console.log('🎨 更新支付后UI...');
        if (typeof updateUnlockInterface === 'function') updateUnlockInterface();
        if (typeof showFullAnalysisContent === 'function') showFullAnalysisContent();
        if (typeof unlockDownloadButton === 'function') unlockDownloadButton();
        if (typeof closePaymentModal === 'function') closePaymentModal();
    },
    
    showSuccessMessage() {
        if (document.getElementById('payment-success-alert')) return;
        const alertDiv = document.createElement('div');
        alertDiv.id = 'payment-success-alert';
        alertDiv.style.cssText = `
            position: fixed; top: 20px; left: 50%; transform: translateX(-50%);
            background: linear-gradient(135deg, #4CAF50, #45a049); color: white;
            padding: 15px 30px; border-radius: 8px; z-index: 10000;
            box-shadow: 0 4px 20px rgba(76, 175, 80, 0.3);
            font-size: 16px; font-weight: bold; animation: slideDown 0.5s ease;
            text-align: center; min-width: 300px; max-width: 90%;
        `;
        alertDiv.innerHTML = `
            <div style="display:flex;align-items:center;justify-content:center;gap:10px;">
                <span style="font-size:20px;">✅</span>
                <span>支付成功！算命报告已解锁</span>
            </div>
            <div style="margin-top:8px;font-size:12px;opacity:0.9;">现在可以查看完整分析和下载报告</div>
        `;
        document.body.appendChild(alertDiv);
        setTimeout(() => {
            if (alertDiv.parentNode) alertDiv.parentNode.removeChild(alertDiv);
        }, 5000);
    },
    
    saveAnalysisBeforePayment() {
        if (!STATE.fullAnalysisResult || !STATE.currentService || !STATE.userData) {
            console.error('无法保存分析数据：缺少必要信息');
            return false;
        }
        try {
            localStorage.setItem('last_analysis_result', STATE.fullAnalysisResult);
            localStorage.setItem('last_analysis_service', STATE.currentService);
            localStorage.setItem('last_user_data', JSON.stringify(STATE.userData));
            localStorage.setItem('last_free_summary', STATE.freeSummary || '');
            localStorage.setItem('last_paid_detail', STATE.paidDetail || '');
            if (STATE.baziData) localStorage.setItem('last_bazi_data', JSON.stringify(STATE.baziData));
            if (STATE.dayunData) localStorage.setItem('last_dayun_data', JSON.stringify(STATE.dayunData));
            if (STATE.partnerData) localStorage.setItem('last_partner_data', JSON.stringify(STATE.partnerData));
            if (STATE.partnerBaziData) localStorage.setItem('last_partner_bazi_data', JSON.stringify(STATE.partnerBaziData));
            if (STATE.partnerDayunData) localStorage.setItem('last_partner_dayun_data', JSON.stringify(STATE.partnerDayunData));
            console.log('✅ 分析数据已保存到 localStorage');
            return true;
        } catch (error) {
            console.error('保存分析数据失败:', error);
            return false;
        }
    }
};

// ============ 【导入所有依赖】 ============
import { SERVICES, STATE, API_CONFIG } from './config.js?v=27';
import { checkAPIStatus, parseBaziData, analyzeBazi, startAnalysisTask, pollAnalysisResult } from './api.js?v=23';
import {
    UI, initFormOptions, updateServiceDisplay,
    updateUnlockInfo, displayPredictorInfo, displayBaziPan,
    displayDayunPan, displayPartnerDayunPan,
    displayLiunianPan, displayPartnerLiunianPan,
    bindServiceImage,
    updateProgress, showPaymentModal, closePaymentModal,
    updateUnlockInterface, showFullAnalysisContent, lockDownloadButton,
    unlockDownloadButton, resetUnlockInterface, animateButtonStretch,
    showLoadingModal, hideLoadingModal, showAnalysisResult,
    hideAnalysisResult, validateForm, collectUserData, prefillFromToolSite
} from './ui.js?v=49';
import { initLiuyaoForm, castFromPrefill, getLiuyaoLast, renderLiuyaoChart } from './liuyao.js?v=1';

var _pollState = {
    active: false,
    taskId: null,
    timer: null,
    progressTimer: null,
    consecutiveErrors: 0,
    pollCount: 0,
    currentStep: 0,
    progressPercent: 0,
    totalSteps: 8,
    stepMessages: null
};

// ============ 支付成功处理函数 ============
function handlePaymentSuccess() {
    STATE.isPaymentUnlocked = true;
    STATE.isDownloadLocked = false;
    closePaymentModal();
    updateUnlockInterface();
    showFullAnalysisContent();
    unlockDownloadButton();

    const lockedOverlay = document.getElementById('locked-overlay');
    if (lockedOverlay) lockedOverlay.style.display = 'none';

    try { localStorage.removeItem('alipay_payment_data'); } catch(e) {}

    PaymentManager.showSuccessMessage();
}

// ============ 确认支付 ============
function confirmPayment() {
    if (!STATE.currentOrderId) {
        alert('请先选择支付方式并完成支付');
        return;
    }
    var confirmed = confirm('如果您已完成支付，请点击"确定"解锁内容。\n如支付遇到问题，请联系客服微信：runzang888');
    if (confirmed) {
        fetch(API_CONFIG.BACKEND_URL + '/api/payment/status/' + STATE.currentOrderId +
              '?token=' + encodeURIComponent(PaymentManager.tokenFor(STATE.currentOrderId)))
            .then(function(response) { return response.json(); })
            .then(function(result) {
                if (result.success && result.data.status === 'paid') {
                    handlePaymentSuccess();
                } else {
                    alert('支付状态未确认，请稍后再试或联系客服');
                }
            })
            .catch(function(error) {
                console.error('检查支付状态失败:', error);
                alert('网络错误，请稍后重试');
            });
    }
}

// ============ 【主要应用函数】 ============

// ============ 已购报告入口（第一层）与订单号找回（第二层）============
function renderPaidOrdersBar() {
    const bar = document.getElementById('paid-orders-bar');
    if (!bar) return;
    const list = PaymentManager.getPaidOrders();
    if (!list.length) { bar.hidden = true; bar.innerHTML = ''; return; }
    bar.hidden = false;
    const fmt = function (ts) {
        const d = new Date(ts || Date.now());
        return (d.getMonth() + 1) + '-' + d.getDate();
    };
    bar.innerHTML = '<span class="pob-tip">已购报告</span>' +
        list.slice(0, 3).map(function (o) {
            return '<button type="button" class="pob-item" data-order="' + escapeHtml(String(o.orderId)) + '">' +
                escapeHtml(o.service || '命理报告') + ' · ' + fmt(o.at) + ' <b>查看</b></button>';
        }).join('');
    bar.querySelectorAll('.pob-item').forEach(function (btn) {
        btn.addEventListener('click', function () {
            PaymentManager.viewPaidOrder(this.getAttribute('data-order'));
        });
    });
}

function openRecoverModal() {
    const m = document.getElementById('recover-modal');
    if (!m) return;
    const err = document.getElementById('recover-err');
    if (err) err.textContent = '';
    m.style.display = 'block';
}

function closeRecoverModal() {
    const m = document.getElementById('recover-modal');
    if (m) m.style.display = 'none';
}

async function submitRecover() {
    const otn = (document.getElementById('recover-otn').value || '').trim();
    const tail = (document.getElementById('recover-tail').value || '').trim();
    const err = document.getElementById('recover-err');
    const btn = document.getElementById('recover-submit');
    if (err) err.textContent = '';
    if (!otn || tail.length < 4) {
        if (err) err.textContent = '请填写完整订单号与交易号后 4 位';
        return;
    }
    btn.disabled = true;
    try {
        const resp = await fetch(API_CONFIG.BACKEND_URL + '/api/payment/recover', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ out_trade_no: otn, trade_tail: tail })
        });
        const r = await resp.json();
        if (!r.success || !r.data) {
            if (err) err.textContent = r.message || '订单号与交易号对不上，请核对后重试';
            return;
        }
        const d = r.data;
        PaymentManager.rememberPaidOrder({
            orderId: d.orderId, outTradeNo: d.outTradeNo || otn,
            token: d.unlockToken || '', service: d.serviceType
        });
        PaymentManager._unlockBundle = d.bundle || null;
        STATE.paidDetail = d.paidDetail || '';
        STATE.isPaymentUnlocked = true;
        STATE.isDownloadLocked = false;
        STATE.currentOrderId = d.orderId;
        localStorage.setItem('last_paid_detail', STATE.paidDetail);
        const restored = await PaymentManager.restoreAnalysis(true);
        if (restored) {
            PaymentManager.updateUIAfterPayment();
            closeRecoverModal();
            const sec = document.getElementById('analysis-result-section');
            if (sec) sec.scrollIntoView({ behavior: 'smooth' });
        } else if (err) {
            err.textContent = '报告正文暂时取不到，请联系客服微信 runzang888';
        }
    } catch (e) {
        if (err) err.textContent = '网络异常，请稍后再试';
    } finally {
        btn.disabled = false;
    }
}

function bindRecoverEvents() {
    const open = document.getElementById('open-recover');
    if (open) open.addEventListener('click', function (e) { e.preventDefault(); openRecoverModal(); });
    const close = document.getElementById('recover-close');
    if (close) close.addEventListener('click', closeRecoverModal);
    const submit = document.getElementById('recover-submit');
    if (submit) submit.addEventListener('click', submitRecover);
    const modal = document.getElementById('recover-modal');
    if (modal) modal.addEventListener('click', function (e) { if (e.target === modal) closeRecoverModal(); });
}

async function initApp() {
    console.log('🚀 应用初始化开始...');
    try {
        console.log('1. 检查支付状态...');
        await PaymentManager.initPaymentCheck();
        console.log('2. 常规初始化...');
        initFormOptions();
        prefillFromToolSite();
        initLiuyaoForm({ onCast: showLiuyaoCastResult });
        updateServiceDisplay(STATE.currentService);
        updateUnlockInfo();
        renderPaidOrdersBar();
        bindRecoverEvents();
        if (!STATE.isPaymentUnlocked) {
            lockDownloadButton();
        }
        setupEventListeners();
        STATE.apiStatus = await checkAPIStatus();
        console.log('✅ 应用初始化完成');
        await handleLiuyaoDeepLink();
    } catch (error) {
        console.error('❌ 应用初始化失败:', error);
    }
}

function setupEventListeners() {
    console.log('设置事件监听器...');
    
    document.querySelectorAll('.service-nav a').forEach(function(link) {
        link.addEventListener('click', function(event) {
            event.preventDefault();
            if (this.dataset.home) {
                if (window.showHomePage) window.showHomePage();
                return;
            }
            var serviceName = this.dataset.service;
            switchService(serviceName);
        });
    });
    
    UI.analyzeBtn().addEventListener('click', startAnalysis);
    var lyDetailBtn = document.getElementById('ly-detail-btn');
    if (lyDetailBtn) lyDetailBtn.addEventListener('click', startLiuyaoAnalysis);
    UI.unlockBtn().addEventListener('click', showPaymentModal);
    UI.downloadReportBtn().addEventListener('click', downloadReport);
    UI.recalculateBtn().addEventListener('click', newAnalysis);
    UI.confirmPaymentBtn().addEventListener('click', confirmPayment);
    UI.cancelPaymentBtn().addEventListener('click', closePaymentModal);
    UI.closePaymentBtn().addEventListener('click', closePaymentModal);
    
    document.addEventListener('keydown', function(event) {
        if (event.key === 'Escape') closePaymentModal();
    });
    
    window.addEventListener('click', function(event) {
        var paymentModal = UI.paymentModal();
        if (event.target === paymentModal) closePaymentModal();
    });
    
    bindServiceImage(UI.heroImage());
    bindServiceImage(UI.detailImage());
}

function switchService(serviceName) {
    console.log('切换服务到:', serviceName, '当前服务:', STATE.currentService);
    if (!SERVICES[serviceName]) {
        console.error('服务不存在:', serviceName);
        return;
    }
    // 切回服务时关闭首页视图（整块内容区：今日命例 + 每日命理科普）
    var homeSection = document.getElementById('home-duo') || document.getElementById('home-section');
    if (homeSection) homeSection.style.display = 'none';
    var seamlessContainer = document.querySelector('.seamless-container');
    if (seamlessContainer) seamlessContainer.style.display = '';
    var oldService = STATE.currentService;
    if (oldService !== serviceName) {
        console.log('切换到不同服务，彻底重置状态');
        STATE.isPaymentUnlocked = false;
        STATE.isDownloadLocked = true;
        STATE.fullAnalysisResult = '';
        STATE.freeSummary = '';
        STATE.paidDetail = '';
        STATE.baziData = null;
        STATE.partnerBaziData = null;
        STATE.currentOrderId = null;
        STATE.userData = null;
        STATE.partnerData = null;
        STATE.dayunData = null;
        STATE.partnerDayunData = null;
        console.log('✅ 所有状态已重置');
    }
    STATE.currentService = serviceName;
    updateServiceDisplay(serviceName);
    updateUnlockInfo();
    resetUnlockInterface();
    lockDownloadButton();
    if (oldService !== serviceName) {
        hideAnalysisResult();
        var freeAnalysisText = UI.freeAnalysisText();
        if (freeAnalysisText) {
            freeAnalysisText.innerHTML = '';
            delete freeAnalysisText.dataset.paidAppended;
        }
        var predictorInfoGrid = UI.predictorInfoGrid();
        if (predictorInfoGrid) predictorInfoGrid.innerHTML = '';
        var baziGrid = UI.baziGrid();
        if (baziGrid) baziGrid.innerHTML = '';
        
        const dayunCards = document.querySelectorAll('.pan-yun');
        dayunCards.forEach(card => {
            if (card.parentNode) card.parentNode.removeChild(card);
        });
        const dayunGrid = document.getElementById('dayun-grid');
        if (dayunGrid) dayunGrid.innerHTML = '';
        const partnerDayunGrid = document.getElementById('partner-dayun-grid');
        if (partnerDayunGrid) partnerDayunGrid.innerHTML = '';
        const liunianGrid = document.getElementById('liunian-grid');
        if (liunianGrid) liunianGrid.innerHTML = '';
        const partnerLiunianGrid = document.getElementById('partner-liunian-grid');
        if (partnerLiunianGrid) partnerLiunianGrid.innerHTML = '';

        var lockedAnalysisText = document.getElementById('locked-analysis-text');
        if (lockedAnalysisText) lockedAnalysisText.innerHTML = '';

        // 六爻问事起卦阶段的显隐（free/locked 收起、详解按钮）切服务时复位
        var freeContent = document.getElementById('free-content');
        if (freeContent) freeContent.style.display = '';
        var lockedContent = document.getElementById('locked-content');
        if (lockedContent) lockedContent.style.display = '';
        var lyDetailWrap = document.getElementById('liuyao-detail-wrap');
        if (lyDetailWrap) lyDetailWrap.style.display = 'none';
        STATE.liuyaoCast = null;

        localStorage.removeItem('alipay_payment_data');
        localStorage.removeItem('last_analysis_result');
        localStorage.removeItem('last_analysis_service');
        localStorage.removeItem('last_user_data');
        localStorage.removeItem('last_free_summary');
        localStorage.removeItem('last_paid_detail');
        localStorage.removeItem('last_bazi_data');
        localStorage.removeItem('last_dayun_data');
        localStorage.removeItem('last_partner_data');
        localStorage.removeItem('last_partner_bazi_data');
        localStorage.removeItem('last_partner_dayun_data');
        console.log('✅ localStorage支付数据已清除');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    console.log('服务切换完成，解锁状态:', STATE.isPaymentUnlocked);
}

function sleep(ms) {
    return new Promise(function(resolve) { setTimeout(resolve, ms); });
}

// ============ DeepSeek报告格式化渲染 ============
function escapeHtml(str) {
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// 免费区只给六块结论的服务：后端按「【章名】/短结论/说明」三行一段拼好，这里渲染成卡片
const OVERVIEW_SERVICES = ['流年运程', '人生详批'];

function renderFreeOverview(text) {
    const segs = [];
    let cur = null;
    text.split('\n').forEach(function (line) {
        const t = line.trim();
        const m = t.match(/^【(.+?)】/);
        if (m) {
            cur = { label: m[1], lines: [] };
            segs.push(cur);
        } else if (cur && t) {
            cur.lines.push(t);
        }
    });
    if (!segs.length) return '<div class="analysis-content">' + escapeHtml(text).replace(/\n/g, '<br>') + '</div>';

    const cards = segs.map(function (seg, i) {
        // 只有一行时当作整句正文（如流年概况），两行以上才拆「短结论 + 说明」
        const head = seg.lines.length > 1 ? seg.lines[0] : '';
        const body = seg.lines.length > 1 ? seg.lines.slice(1).join(' ') : (seg.lines[0] || '');
        const isHook = i === segs.length - 1;
        // 首块（命局格局）、行业方向、末尾钩子整行铺开；喜用/忌神、大运/流年两两成对
        const wide = isHook || i === 0 || seg.label === '行业方向';
        return '<div class="ov-card' + (wide ? ' ov-wide' : '') + (isHook ? ' ov-hook' : '') + '">' +
            '<div class="ov-k"><span class="ov-n">' + (i < 9 ? '0' : '') + (i + 1) + '</span>' + escapeHtml(seg.label) + '</div>' +
            (head ? '<div class="ov-h">' + escapeHtml(head) + '</div>' : '') +
            (body ? '<p class="ov-p">' + escapeHtml(body) + '</p>' : '') +
            '</div>';
    });
    return '<div class="ov-grid">' + cards.join('') + '</div>';
}

// 六爻问事详解不设模板：DeepSeek 自由发挥（Markdown：标题/加粗/列表/引用/分隔线/表格），按行渲染成站点版式
function renderLiuyaoReport(text) {
    const raw = String(text || '').replace(/\r\n?/g, '\n');
    if (!raw.trim()) return '';

    const inline = function (s) {
        return escapeHtml(String(s))
            .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
            .replace(/__(.+?)__/g, '<strong>$1</strong>')
            .replace(/`([^`]+)`/g, '<code>$1</code>')
            .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    };

    const html = [];
    let para = [];
    let list = [];
    let table = [];

    const flushPara = function () {
        if (!para.length) return;
        html.push('<p class="ly-md-p">' + para.map(inline).join('<br>') + '</p>');
        para = [];
    };
    const flushList = function () {
        if (!list.length) return;
        html.push('<div class="ly-md-list">' + list.map(function (it) {
            return '<div class="ly-md-li ' + (it.ordered ? 'ly-md-li-ol' : 'ly-md-li-ul') + '">' + inline(it.text) + '</div>';
        }).join('') + '</div>');
        list = [];
    };
    const flushTable = function () {
        if (!table.length) return;
        const rows = table
            .map(function (r) {
                return r.replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (c) { return c.trim(); });
            })
            .filter(function (cells) {
                return !cells.every(function (c) { return c === '' || /^:?-{2,}:?$/.test(c); });
            });
        if (rows.length) {
            let t = '<div class="ly-md-table-wrap"><table class="ly-md-table"><tbody>';
            rows.forEach(function (cells, ri) {
                t += '<tr>' + cells.map(function (c) {
                    return ri === 0 ? '<th>' + inline(c) + '</th>' : '<td>' + inline(c) + '</td>';
                }).join('') + '</tr>';
            });
            html.push(t + '</tbody></table></div>');
        }
        table = [];
    };
    const flushAll = function () { flushPara(); flushList(); flushTable(); };

    raw.split('\n').forEach(function (rawLine) {
        const line = rawLine.replace(/\s+$/, '');
        const t = line.trim();
        if (!t) { flushAll(); return; }
        if (/^([-*_]\s*){3,}$/.test(t)) { flushAll(); html.push('<div class="ly-md-hr"></div>'); return; }
        const hm = t.match(/^(#{1,6})\s+(.+)$/);
        if (hm) {
            flushAll();
            const lv = hm[1].length <= 2 ? 2 : 3;
            html.push('<div class="ly-md-h ly-md-h' + lv + '">' + inline(hm[2].trim()) + '</div>');
            return;
        }
        if (t.charAt(0) === '|') { flushPara(); flushList(); table.push(t); return; }
        const ul = line.match(/^\s*[-*+•·]\s+(.+)$/);
        if (ul) { flushPara(); flushTable(); list.push({ ordered: false, text: ul[1] }); return; }
        const ol = line.match(/^\s*(\d+[.)])\s+(.+)$/) || line.match(/^\s*(\d+、)\s*(.+)$/);
        if (ol) { flushPara(); flushTable(); list.push({ ordered: true, text: ol[1] + ' ' + ol[2] }); return; }
        const qm = line.match(/^>\s?(.*)$/);
        if (qm) { flushAll(); html.push('<div class="ly-md-quote">' + inline(qm[1]) + '</div>'); return; }
        flushList(); flushTable();
        para.push(t);
    });
    flushAll();

    return '<div class="ds-segment ds-analysis ly-md-wrap">' + html.join('') + '</div>';
}

function renderDeepSeekSection(text, part) {
    if (!text) return '';

    if (part === 'free' && OVERVIEW_SERVICES.indexOf(STATE.currentService) >= 0) {
        return renderFreeOverview(text);
    }
    if (part !== 'free' && STATE.currentService === '六爻问事') {
        return renderLiuyaoReport(text);
    }

    const CONCLUSION_HEADERS = ['综合结论'];
    const segments = [];
    const lines = text.split('\n');
    let currentHeader = '';
    let currentLines = [];

    for (const line of lines) {
        const headerMatch = line.trim().match(/^【(.+?)】/);
        if (headerMatch) {
            if (currentHeader || currentLines.length > 0) {
                segments.push({ header: currentHeader, content: currentLines.join('\n').trim() });
            }
            currentHeader = headerMatch[1];
            currentLines = [];
            const rest = line.trim().replace(/^【.+?】/, '').trim();
            if (rest) currentLines.push(rest);
        } else {
            currentLines.push(line);
        }
    }
    if (currentHeader || currentLines.length > 0) {
        segments.push({ header: currentHeader, content: currentLines.join('\n').trim() });
    }

    if (segments.length === 0) {
        return `<div class="ds-content ds-analysis">${escapeHtml(text).replace(/\n/g, '<br>')}</div>`;
    }

    // 历史报告兜底：2026-09-24~11 的续写逻辑把整篇付费章节写了两遍，同章名只渲染第一份
    const seenHeaders = new Set();
    const uniqueSegments = segments.filter(function (seg) {
        if (!seg.header) return true;
        if (seenHeaders.has(seg.header)) return false;
        seenHeaders.add(seg.header);
        return true;
    });

    let html = '';
    for (const seg of uniqueSegments) {
        const isConclusion = CONCLUSION_HEADERS.includes(seg.header);
        const contentHtml = escapeHtml(seg.content).replace(/\n/g, '<br>');
        const headerHtml = escapeHtml('【' + seg.header + '】');

        if (isConclusion) {
            html += `<div class="ds-segment ds-conclusion">
                <div class="ds-header ds-header-conclusion">${headerHtml}</div>
                <div class="ds-content ds-conclusion-text">${contentHtml}</div>
            </div>`;
        } else {
            html += `<div class="ds-segment ds-analysis">
                <div class="ds-header ds-header-analysis">${headerHtml}</div>
                <div class="ds-content ds-analysis-text">${contentHtml}</div>
            </div>`;
        }
    }

    return html;
}

// ============ 六爻问事：起卦（免费）→ 卦象吉凶详解（DeepSeek）→ 付款解锁 ============
function hideLiuyaoDetailBtn() {
    var wrap = document.getElementById('liuyao-detail-wrap');
    if (wrap) wrap.style.display = 'none';
}

// 起卦完成后（本地 cast）：展示起卦信息与卦盘，免费/锁定区先收起，留「卦象吉凶详解」按钮
function showLiuyaoCastResult(r) {
    if (!r) return;
    STATE.liuyaoCast = r;
    STATE.userData = r;
    STATE.fullAnalysisResult = '';
    STATE.freeSummary = '';
    STATE.paidDetail = '';
    STATE.baziData = null;
    STATE.dayunData = null;
    STATE.isPaymentUnlocked = false;
    STATE.isDownloadLocked = true;
    lockDownloadButton();

    var freeContent = document.getElementById('free-content');
    if (freeContent) freeContent.style.display = 'none';
    var lockedContent = document.getElementById('locked-content');
    if (lockedContent) lockedContent.style.display = 'none';
    var lockedOverlay = document.getElementById('locked-overlay');
    if (lockedOverlay) lockedOverlay.style.display = '';
    var lockedText = document.getElementById('locked-analysis-text');
    if (lockedText) { lockedText.innerHTML = ''; lockedText.style.display = 'none'; }
    var freeText = document.getElementById('free-analysis-text');
    if (freeText) { freeText.innerHTML = ''; delete freeText.dataset.paidAppended; }

    try { updateServiceDisplay('六爻问事'); } catch (e) { console.warn('updateServiceDisplay失败:', e); }
    updateUnlockInfo();
    resetUnlockInterface();

    displayPredictorInfo();
    displayBaziPan();

    var resultServiceName = document.getElementById('result-service-name');
    if (resultServiceName) resultServiceName.textContent = '六爻问事分析报告';

    var wrap = document.getElementById('liuyao-detail-wrap');
    if (wrap) wrap.style.display = '';
    showAnalysisResult();
}

async function startLiuyaoAnalysis() {
    console.log('开始六爻问事分析...');
    if (STATE.currentService !== '六爻问事') return;
    if (STATE.apiStatus !== 'online') {
        alert('⚠️ API连接异常，请稍后再试或检查网络连接。');
        return;
    }
    var castResult = STATE.liuyaoCast || getLiuyaoLast();
    if (!castResult) {
        alert('请先完成起卦（装卦排盘），再查看卦象吉凶详解');
        return;
    }
    if (_pollState.active) {
        console.log('已有分析任务进行中');
        return;
    }

    STATE.userData = castResult;
    STATE.fullAnalysisResult = '';
    STATE.baziData = null;
    STATE.dayunData = null;
    STATE.partnerBaziData = null;
    STATE.partnerDayunData = null;
    STATE.isPaymentUnlocked = false;
    STATE.isDownloadLocked = true;
    lockDownloadButton();

    var serviceConfig = SERVICES['六爻问事'];
    var totalSteps = serviceConfig.analysisSteps ? serviceConfig.analysisSteps.length : 4;

    showLoadingModal();
    try {
        updateProgress(1, totalSteps, '六爻装卦排盘', 10, '正在整理起卦信息...');
        await sleep(200);
        updateProgress(2, totalSteps, serviceConfig.analysisSteps[1] || '整理起卦信息', 20, '正在按节气核定月建、日辰与旬空...');

        var taskId = await startAnalysisTask(castResult, '六爻问事', true);
        console.log('✅ 六爻问事任务已创建:', taskId);
        hideLiuyaoDetailBtn();

        _pollState.active = true;
        _pollState.taskId = taskId;
        _pollState.consecutiveErrors = 0;
        _pollState.pollCount = 0;
        _pollState.currentStep = 2;
        _pollState.progressPercent = 25;
        _pollState.totalSteps = totalSteps;
        _pollState.stepMessages = [
            '正在整理起卦信息...',
            '正在按节气核定月建、日辰...',
            '正在按《增删卜易》的解卦过程逐爻详解...',
            '正在总结断语...'
        ];
        localStorage.setItem('current_task_id', taskId);
        STATE.currentTaskId = taskId;

        _pollState.progressTimer = setInterval(function() {
            if (_pollState.progressPercent < 80) {
                _pollState.currentStep = Math.min(_pollState.currentStep + 1, totalSteps - 1);
                _pollState.progressPercent = Math.min(_pollState.progressPercent + Math.floor(Math.random() * 5 + 3), 80);
                var stepLabels = serviceConfig.analysisSteps || [];
                var stepLabel = stepLabels[_pollState.currentStep] || '分析中';
                var msgs = _pollState.stepMessages || [];
                var msg = msgs[_pollState.currentStep % msgs.length] || '正在深度分析...';
                updateProgress(_pollState.currentStep, totalSteps, stepLabel, _pollState.progressPercent, msg);
            }
        }, 2000);

        _startPolling();
    } catch (error) {
        console.error('❌ 创建六爻问事任务失败:', error);
        hideLoadingModal();
        _stopPolling();

        var errMsg = String(error && error.message || error || '');
        if (errMsg.indexOf('今日测算次数已用完') !== -1) {
            alert(errMsg + '\n\n如已付费仍需加急，请联系客服。');
            return;
        }
        alert('卦象详解失败，请稍后再试。\n\n错误详情：' + errMsg);
    }
}

async function _handleLiuyaoAnalysisResult(result) {
    var totalSteps = _pollState.totalSteps;
    console.log('✅ 六爻问事分析完成');

    STATE.fullAnalysisResult = result.polished_report || '';
    STATE.baziData = null;
    STATE.dayunData = null;
    STATE.freeSummary = result.free_summary || '';
    STATE.paidDetail = result.paid_detail || '';
    if (!STATE.userData) STATE.userData = STATE.liuyaoCast || getLiuyaoLast();

    displayPredictorInfo();
    displayBaziPan();

    var freeText = document.getElementById('free-analysis-text');
    if (freeText) {
        if (STATE.freeSummary) {
            freeText.innerHTML = renderDeepSeekSection(STATE.freeSummary, 'free');
        } else {
            freeText.innerHTML = '<div class="analysis-content" style="color:#999;text-align:center;padding:20px;">暂无分析摘要</div>';
        }
        delete freeText.dataset.paidAppended;
    }
    var freeContent = document.getElementById('free-content');
    if (freeContent) freeContent.style.display = '';
    var lockedContent = document.getElementById('locked-content');
    if (lockedContent) lockedContent.style.display = '';
    var lockedOverlay = document.getElementById('locked-overlay');
    if (lockedOverlay) lockedOverlay.style.display = '';
    var lockedText = document.getElementById('locked-analysis-text');
    if (lockedText) {
        if (STATE.paidDetail) {
            lockedText.innerHTML = renderDeepSeekSection(STATE.paidDetail, 'paid');
        } else {
            lockedText.innerHTML = '<div class="analysis-content" style="color:#999;text-align:center;">暂无详细报告</div>';
        }
        lockedText.style.display = 'none';
    }

    hideLiuyaoDetailBtn();

    if (STATE.isPaymentUnlocked) {
        updateUnlockInterface();
        showFullAnalysisContent();
        unlockDownloadButton();
    }

    updateProgress(totalSteps - 1, totalSteps, '整理卦象详解', 90, '卦象详解整理完成');
    await sleep(300);
    updateProgress(totalSteps, totalSteps, '✅ 分析完成', 100, '✅ 卦象详解已完成！');
    await sleep(400);
    hideLoadingModal();
    showAnalysisResult();
    PaymentManager.saveAnalysisBeforePayment();
}

// 工具站六爻排盘页「卦象吉凶详解」带参跳转过来：回填起卦信息→起卦→直接进入 DeepSeek 解析
async function handleLiuyaoDeepLink() {
    var q = new URLSearchParams(location.search);
    if (q.get('from') !== 'liuyao') return;
    var pack = new URLSearchParams();
    ['lq', 'lt', 'ls'].forEach(function(k) { if (q.get(k)) pack.set(k, q.get(k)); });
    try {
        ['from', 'lq', 'lt', 'ls'].forEach(function(k) { q.delete(k); });
        var rest = q.toString();
        history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
    } catch (e) { /* ignore */ }
    if (!pack.get('lq') || !/^[0-3]{6}$/.test(pack.get('ls') || '')) return;

    switchService('六爻问事');
    var r = await castFromPrefill(pack);
    if (!r) return;
    setTimeout(function() { startLiuyaoAnalysis(); }, 300);
}

async function startAnalysis() {
    console.log('开始命理分析...');
    if (STATE.currentService === '六爻问事') {
        return startLiuyaoAnalysis();
    }
    
    if (STATE.apiStatus !== 'online') {
        alert('⚠️ API连接异常，请稍后再试或检查网络连接。');
        return;
    }
    
    if (!validateForm()) {
        alert('请填写完整的个人信息');
        return;
    }
    
    if (_pollState.active) {
        console.log('已有分析任务进行中');
        return;
    }
    
    var resultServiceName = document.getElementById('result-service-name');
    if (resultServiceName) {
        resultServiceName.textContent = STATE.currentService + '分析报告';
    }
    
    STATE.fullAnalysisResult = '';
    STATE.baziData = null;
    STATE.partnerBaziData = null;
    STATE.isPaymentUnlocked = false;
    STATE.isDownloadLocked = true;
    STATE.dayunData = null;
    STATE.partnerDayunData = null;

    lockDownloadButton();
    animateButtonStretch();
    showLoadingModal();
    
    var serviceConfig = SERVICES[STATE.currentService];
    var totalSteps = serviceConfig.analysisSteps ? serviceConfig.analysisSteps.length : 8;
    
    try {
        collectUserData();
        updateProgress(1, totalSteps, '验证用户信息', 5, '正在验证用户信息...');
        await sleep(300);
        
        var freeAnalysisText = UI.freeAnalysisText();
        if (freeAnalysisText) {
            freeAnalysisText.innerHTML = '<div class="loading-text">正在生成分析结果...</div>';
        }
        
        console.log('🔮 创建分析任务...');
        updateProgress(1, totalSteps, '八字排盘计算', 10, '正在排列八字四柱...');
        
        var taskId = await startAnalysisTask(STATE.userData, STATE.currentService, true);
        console.log('✅ 任务已创建:', taskId);
        
        _pollState.active = true;
        _pollState.taskId = taskId;
        _pollState.consecutiveErrors = 0;
        _pollState.pollCount = 0;
        _pollState.currentStep = 1;
        _pollState.progressPercent = 10;
        _pollState.totalSteps = totalSteps;
        _pollState.stepMessages = null;
        localStorage.setItem('current_task_id', taskId);
        STATE.currentTaskId = taskId;
        
        _pollState.progressTimer = setInterval(function() {
            if (_pollState.progressPercent < 75) {
                _pollState.currentStep = Math.min(_pollState.currentStep + 1, totalSteps - 1);
                _pollState.progressPercent = Math.min(_pollState.progressPercent + Math.floor(Math.random() * 5 + 3), 75);
                var stepLabels = serviceConfig.analysisSteps || [];
                var stepLabel = stepLabels[_pollState.currentStep] || '分析中';
                var stepMessages = [
                    '正在排列八字四柱...',
                    '正在计算大运排盘...',
                    '正在分析用神喜忌...',
                    '正在解析性格特点...',
                    '正在推算流年运势...',
                    '正在综合评估命局...',
                    '正在生成详细报告...',
                    '正在润色分析结果...'
                ];
                var msg = stepMessages[_pollState.currentStep % stepMessages.length] || '正在深度分析...';
                updateProgress(_pollState.currentStep, totalSteps, stepLabel, _pollState.progressPercent, msg);
            }
        }, 2000);
        
        _startPolling();
        
    } catch (error) {
        console.error('❌ 创建任务失败:', error);
        hideLoadingModal();
        _stopPolling();
        
        var errMsg = String(error && error.message || error || '');
        // 后端限流文案本身就是给用户看的结论，不能再套一层「请稍后再试」并重复贴详情
        if (errMsg.indexOf('今日测算次数已用完') !== -1) {
            alert(errMsg + '\n\n如已付费仍需加急，请联系客服。');
            return;
        }
        var errorMessage = '命理分析失败，请稍后再试。';
        if (errMsg.indexOf('401') !== -1 || errMsg.indexOf('Unauthorized') !== -1) {
            errorMessage = 'API密钥错误，请联系管理员。';
        } else if (errMsg.indexOf('网络') !== -1 || errMsg.indexOf('Network') !== -1) {
            errorMessage = '网络连接失败，请检查您的网络设置。';
        } else if (errMsg.indexOf('超时') !== -1 || errMsg.indexOf('timeout') !== -1) {
            errorMessage = '分析请求超时，请稍后再试。';
        }
        alert(errorMessage + '\n\n错误详情：' + errMsg);
    }
}

function _startPolling() {
    if (_pollState.timer) clearInterval(_pollState.timer);
    
    _pollState.timer = setInterval(async function() {
        if (!_pollState.active) return;
        
        _pollState.pollCount++;
        if (_pollState.pollCount > 100) {
            _stopPolling();
            hideLoadingModal();
            localStorage.removeItem('current_task_id');
            alert('分析时间过长，请稍后重试。如问题持续存在，请联系客服。');
            return;
        }
        
        try {
            var result = await pollAnalysisResult(_pollState.taskId);
            _pollState.consecutiveErrors = 0;
            
            if (result.status === 'completed') {
                _stopPolling();
                // 这里绝不能清 current_task_id：下单在分析完成之后，清掉就等于订单绑不上报告，
                // 支付回来时解锁接口取不到正文，用户付了钱看不到报告。新一轮分析会自然覆盖它。
                console.log('✅ 分析任务完成');
                _handleAnalysisResult(result.data);
            } else if (result.status === 'failed') {
                _stopPolling();
                hideLoadingModal();
                localStorage.removeItem('current_task_id');
                alert('分析失败：' + (result.error || '未知错误') + '\n请稍后重试。');
            }
        } catch (error) {
            _pollState.consecutiveErrors++;
            console.warn('轮询失败 (' + _pollState.consecutiveErrors + '/5):', error.message);
            
            if (_pollState.consecutiveErrors >= 5) {
                _stopPolling();
                hideLoadingModal();
                localStorage.removeItem('current_task_id');
                alert('网络连接中断，分析结果可能仍在生成中。\n请稍后重新进入页面查看。');
            }
        }
    }, 3000);
}

function _stopPolling() {
    _pollState.active = false;
    if (_pollState.timer) {
        clearInterval(_pollState.timer);
        _pollState.timer = null;
    }
    if (_pollState.progressTimer) {
        clearInterval(_pollState.progressTimer);
        _pollState.progressTimer = null;
    }
}

async function _handleAnalysisResult(result) {
    var totalSteps = _pollState.totalSteps;
    
    if (STATE.currentService === '六爻问事') {
        await _handleLiuyaoAnalysisResult(result);
        return;
    }

    console.log('✅ 综合分析完成');
    console.log('返回数据:', result);
    
    STATE.fullAnalysisResult = result.polished_report;
    STATE.baziData = result.bazi_pan;
    
    if (result.dayun_pan && result.dayun_pan.length > 0) {
        STATE.dayunData = result.dayun_pan;
        console.log('✅ 大运数据已保存:', STATE.dayunData);
    }
    
    displayPredictorInfo();
    displayBaziPan();
    
    if (result.dayun_pan && result.dayun_pan.length > 0) {
        displayDayunPan(result.dayun_pan);
        displayLiunianPan(result.dayun_pan);
        console.log('✅ 大运排盘已显示');
    }
    
    if (STATE.currentService === '八字合婚' && result.partner_bazi_pan) {
        STATE.partnerBaziData = result.partner_bazi_pan;
        console.log('✅ 伴侣八字数据已保存:', STATE.partnerBaziData);
        
        displayBaziPan();

        if (result.partner_dayun_pan && result.partner_dayun_pan.length > 0) {
            STATE.partnerDayunData = result.partner_dayun_pan;
            console.log('✅ 伴侣大运数据已保存:', STATE.partnerDayunData);
            displayPartnerDayunPan(result.partner_dayun_pan);
            displayPartnerLiunianPan(result.partner_dayun_pan);
            console.log('✅ 伴侣大运排盘已显示');
        }
    }
    
    STATE.freeSummary = result.free_summary || '';
    STATE.paidDetail = result.paid_detail || '';
    console.log('📊 DeepSeek免费摘要长度:', STATE.freeSummary.length, '付费详情长度:', STATE.paidDetail.length);
    
    const freeText = document.getElementById('free-analysis-text');
    if (freeText) {
        if (STATE.freeSummary) {
            freeText.innerHTML = renderDeepSeekSection(STATE.freeSummary, 'free');
            console.log('✅ DeepSeek免费摘要已显示');
        } else {
            freeText.innerHTML = '<div class="analysis-content" style="color: #999; text-align: center; padding: 20px;">暂无分析摘要</div>';
        }
    }
    
    const lockedText = document.getElementById('locked-analysis-text');
    if (lockedText) {
        if (STATE.paidDetail) {
            lockedText.innerHTML = renderDeepSeekSection(STATE.paidDetail, 'paid');
            lockedText.style.display = 'none';
            console.log('✅ DeepSeek付费详情已预加载（隐藏状态）');
        } else {
            lockedText.innerHTML = '<div class="analysis-content" style="color: #999; text-align: center;">暂无详细报告</div>';
            lockedText.style.display = 'none';
        }
    }
    
    if (STATE.isPaymentUnlocked) {
        updateUnlockInterface();
        showFullAnalysisContent();
        unlockDownloadButton();
    }
    
    var currentStep = totalSteps - 1;
    updateProgress(currentStep, totalSteps, '生成排盘结果', 85, '八字排盘生成完成');
    await sleep(300);
    
    updateProgress(currentStep, totalSteps, '整理分析报告', 95, '报告整理完成');
    await sleep(300);
    
    updateProgress(totalSteps, totalSteps, '✅ 分析完成', 100, '✅ 所有分析项目已完成！');
    await sleep(500);
    
    hideLoadingModal();
    showAnalysisResult();
    
    console.log('命理分析完成，结果已显示');
    
    PaymentManager.saveAnalysisBeforePayment();
    
    var paymentData = PaymentManager.getPaymentData();
    if (paymentData && paymentData.verified) {
        var savedService = localStorage.getItem('last_analysis_service');
        if (savedService === STATE.currentService && !STATE.isPaymentUnlocked) {
            console.log('当前服务已支付，自动解锁');
            setTimeout(function() {
                PaymentManager.updateUIAfterPayment();
            }, 500);
        }
    }
}

document.addEventListener('visibilitychange', function() {
    if (document.visibilityState === 'visible' && _pollState.active) {
        console.log('📱 页面恢复可见，检查轮询状态...');
        if (!_pollState.timer) {
            _startPolling();
        }
    }
});

function downloadReport() {
    console.log('📥 尝试下载报告...');
    console.log('状态检查:', {
        isDownloadLocked: STATE.isDownloadLocked,
        isPaymentUnlocked: STATE.isPaymentUnlocked,
        hasUserData: !!STATE.userData,
        hasAnalysisResult: !!STATE.fullAnalysisResult,
        currentService: STATE.currentService
    });
    
    if (STATE.isPaymentUnlocked && STATE.isDownloadLocked) {
        console.log('⚠️ 状态不一致，强制解锁下载');
        STATE.isDownloadLocked = false;
        if (typeof unlockDownloadButton === 'function') unlockDownloadButton();
    }
    
    if (STATE.isDownloadLocked) {
        alert('请先解锁完整报告才能下载！');
        showPaymentModal();
        return;
    }
    
    if (!STATE.userData || !STATE.fullAnalysisResult) {
        alert('请先进行测算分析');
        return;
    }
    
    var currentServiceName = STATE.currentService || '人生详批';
    
    var predictorInfo;
    if (currentServiceName === '六爻问事') {
        var lud = STATE.userData || {};
        predictorInfo = '六爻问事报告\n\n占问之事：' + (lud.question || '')
            + '\n起卦时间：' + (lud.localTime || '') + '（北京时间）'
            + '\n月建：' + (lud.yueJian || '') + '月　日辰：' + (lud.riChen || '') + '日　旬空：' + ((lud.xunKong || []).join(''))
            + '\n本卦：' + ((lud.benGua && lud.benGua.name) || '') + (lud.bianGua && lud.bianGua.name ? '　变卦：' + lud.bianGua.name : '')
            + '\n测算服务：' + currentServiceName + '\n测算时间：' + new Date().toLocaleString('zh-CN');
    } else {
        predictorInfo = '命理分析报告 - ' + currentServiceName + '\n\n预测者信息：\n姓名：' + STATE.userData.name + '\n性别：' + STATE.userData.gender + '\n出生时间：' + (STATE.userData.birthText || (STATE.userData.birthYear + '年' + STATE.userData.birthMonth + '月' + STATE.userData.birthDay + '日' + STATE.userData.birthHour + '时' + STATE.userData.birthMinute + '分')) + '\n出生城市：' + STATE.userData.birthCity + '\n测算服务：' + currentServiceName + '\n测算时间：' + new Date().toLocaleString('zh-CN');
    }
    
    if (currentServiceName === '八字合婚' && STATE.partnerData) {
        predictorInfo += '\n\n伴侣信息：\n姓名：' + STATE.partnerData.partnerName + '\n性别：' + STATE.partnerData.partnerGender + '\n出生时间：' + STATE.partnerData.partnerBirthYear + '年' + STATE.partnerData.partnerBirthMonth + '月' + STATE.partnerData.partnerBirthDay + '日' + STATE.partnerData.partnerBirthHour + '时' + STATE.partnerData.partnerBirthMinute + '分\n出生城市：' + STATE.partnerData.partnerBirthCity;
    }
    
    var baziInfo = '';
    if (STATE.baziData && STATE.baziData.year && STATE.baziData.month && STATE.baziData.day && STATE.baziData.hour) {
        baziInfo = '八字排盘：\n年柱：' + STATE.baziData.year.ganzhi + ' (' + STATE.baziData.year.nayin + ')\n月柱：' + STATE.baziData.month.ganzhi + ' (' + STATE.baziData.month.nayin + ')\n日柱：' + STATE.baziData.day.ganzhi + ' (' + STATE.baziData.day.nayin + ')\n时柱：' + STATE.baziData.hour.ganzhi + ' (' + STATE.baziData.hour.nayin + ')';
    }
    
    var reportContent = '命理分析报告 - ' + STATE.currentService + '\n\n' + predictorInfo + '\n\n' + baziInfo + '\n\n' + STATE.fullAnalysisResult + '\n\n--- 命理分析服务平台 ---\n分析时间：' + new Date().toLocaleString('zh-CN') + '\n使用技术：DeepSeek AI命理分析系统';
    
    var blob = new Blob([reportContent], { type: 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = (currentServiceName === '六爻问事' ? '六爻问事报告' : ('命理分析报告_' + STATE.userData.name)) + '_' + new Date().toISOString().slice(0, 10) + '.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    console.log('报告下载完成');
}

function newAnalysis() {
    console.log('重新测算...');
    STATE.isPaymentUnlocked = false;
    STATE.isDownloadLocked = true;
    lockDownloadButton();
    hideAnalysisResult();
    resetUnlockInterface();
    var freeAnalysisText = UI.freeAnalysisText();
    if (freeAnalysisText) {
        freeAnalysisText.innerHTML = '';
        delete freeAnalysisText.dataset.paidAppended;
    }
    STATE.currentOrderId = null;
    STATE.fullAnalysisResult = '';
    STATE.freeSummary = '';
    STATE.paidDetail = '';
    STATE.baziData = null;
    STATE.partnerBaziData = null;
    STATE.dayunData = null;
    STATE.partnerDayunData = null;

    localStorage.removeItem('last_analysis_result');
    localStorage.removeItem('last_analysis_service');
    localStorage.removeItem('last_user_data');
    localStorage.removeItem('last_free_summary');
    localStorage.removeItem('last_paid_detail');
    localStorage.removeItem('last_bazi_data');
    localStorage.removeItem('last_dayun_data');
    localStorage.removeItem('last_partner_data');
    localStorage.removeItem('last_partner_bazi_data');
    localStorage.removeItem('last_partner_dayun_data');
    localStorage.removeItem('alipay_payment_data');

    const dayunCards = document.querySelectorAll('.dayun-pan-card');
    dayunCards.forEach(card => { if (card.parentNode) card.parentNode.removeChild(card); });

    var lyDetailWrap = document.getElementById('liuyao-detail-wrap');
    if (lyDetailWrap) lyDetailWrap.style.display = 'none';
    STATE.liuyaoCast = null;
    var freeContent = document.getElementById('free-content');
    if (freeContent) freeContent.style.display = '';
    var lockedContent = document.getElementById('locked-content');
    if (lockedContent) lockedContent.style.display = '';

    window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ============ 【页面初始化】 ============
window.addEventListener('DOMContentLoaded', initApp);

// 导出给全局使用
window.switchService = switchService;
window.startAnalysis = startAnalysis;
window.showPaymentModal = showPaymentModal;
window.closePaymentModal = closePaymentModal;
window.confirmPayment = confirmPayment;
window.downloadReport = downloadReport;
window.newAnalysis = newAnalysis;
window.handlePaymentSuccess = handlePaymentSuccess;
window.PaymentManager = PaymentManager;
window.STATE = STATE;
window.renderDeepSeekSection = renderDeepSeekSection;
