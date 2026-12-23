// 服务配置数据
export const SERVICES = {
    '流年运程': {
        heroImage: 'https://runzang-1388534671.cos.ap-guangzhou.myqcloud.com/images/2-1.webp',
        detailImage: 'https://runzang-1388534671.cos.ap-guangzhou.myqcloud.com/images/2-2.webp',
        price: 10,
        originalPrice: 28,
        lockedItems: [
            '八字喜用分析',
            '性格特点',
            '适宜行业职业推荐',
            '富贵层次评估',
            '测算当年及往后5年运势',
            '事业财运走向分析',
            '婚姻感情趋势分析',
            '年度发展建议',
            '重要注意事项'
        ],
        analysisSteps: [
            '八字排盘',
            '大运排盘',
            '八字喜用分析',
            '性格特点',
            '适宜行业职业推荐',
            '富贵层次评估',
            '测算当年及往后5年运势',
            '事业财运走向分析',
            '婚姻感情趋势分析',
            '年度发展建议',
            '重要注意事项'
        ]
    },
    '人生详批': {
        heroImage: 'https://runzang-1388534671.cos.ap-guangzhou.myqcloud.com/images/3-1.webp',
        detailImage: 'https://runzang-1388534671.cos.ap-guangzhou.myqcloud.com/images/3-2.webp',
        price: 15,
        originalPrice: 38,
        lockedItems: [
            '八字喜用分析',
            '性格特点',
            '适宜行业职业推荐',
            '富贵层次评估',
            '人生每步大运吉凶分析',
            '人生高低点分析',
            '往后关键流年分析',
            '重要人生事项提醒',
            '风水建议',
            '个人发展建议'
        ],
        analysisSteps: [
            '八字排盘',
            '大运排盘',
            '八字喜用分析',
            '性格特点',
            '适宜行业职业推荐',
            '富贵层次评估',
            '人生每步大运吉凶分析',
            '人生高低点分析',
            '往后关键流年分析',
            '重要人生事项提醒',
            '风水建议',
            '个人发展建议'
        ]
    },
    '八字合婚': {
        heroImage: 'https://runzang-1388534671.cos.ap-guangzhou.myqcloud.com/images/4-1.webp',
        detailImage: 'https://runzang-1388534671.cos.ap-guangzhou.myqcloud.com/images/4-2.webp',
        price: 15,
        originalPrice: 38,
        lockedItems: [
            '双方八字契合度分析',
            '双方性格匹配度分析',
            '婚姻稳定性分析',
            '婚姻建议和注意事项'
        ],
        analysisSteps: [
            '用户八字排盘',
            '伴侣八字排盘',
            '双方八字喜用分析',
            '双方性格特点',
            '双方八字契合度分析',
            '双方性格匹配度分析',
            '婚姻稳定性分析',
            '婚姻建议和注意事项'
        ]
    },
    '六爻问事': {
        heroImage: 'https://runzang-1388534671.cos.ap-guangzhou.myqcloud.com/images/3-1.webp',
        detailImage: 'https://runzang-1388534671.cos.ap-guangzhou.myqcloud.com/images/3-2.webp',
        price: 10,
        originalPrice: 28,
        lockedItems: [
            '卦象逐爻详解',
            '用神取法与旺衰判断',
            '动爻变爻生克分析',
            '吉凶应期与总结断语'
        ],
        analysisSteps: [
            '六爻装卦排盘',
            '整理起卦信息',
            '按《增删卜易》逐爻详解',
            '总结断语'
        ]
    }
};

// 全局状态
export const STATE = {
    currentService: '人生详批',
    fullAnalysisResult: '',
    freeSummary: '',
    paidDetail: '',
    baziData: null,
    partnerBaziData: null,
    dayunData: null,
    partnerDayunData: null,
    currentOrderId: null,
    currentOutTradeNo: null,
    currentTaskId: null,
    userData: null,
    partnerData: null,
    apiStatus: null,
    isPaymentUnlocked: false,
    isDownloadLocked: true
};

// ★★★ API 配置 ★★★
export const API_CONFIG = {
    BACKEND_URL: 'https://api.runzang.top',
    TIMEOUT: 120000
};
