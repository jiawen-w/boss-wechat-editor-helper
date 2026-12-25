/**
 * 公众号编辑岗位严格筛选引擎（纯函数，浏览器 MAIN 世界与 Node 测试通用）
 *
 * 核心原则：宁缺毋滥，如果没有符合的就不要投。
 * 1. 岗位必须明确聚焦「微信公众号运营/编辑/撰稿/排版」（AI 方向或其他方向均可）。
 * 2. 兼职：不限地域，允许投递。
 * 3. 全职：仅限北京市海淀区，其他城市及北京其他区全部跳过。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WechatEditorFilter = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_SEARCH_KEYWORDS = [
    '全国:兼职公众号编辑',
    '全国:兼职公众号运营',
    '全国:兼职AI编辑',
    '全国:兼职公众号写手',
    '全国:兼职AI撰稿',
    '全国:远程公众号编辑',
    '全国:公众号约稿',
    '全国:公众号运营',
    '全国:公众号编辑',
    '全国:AI编辑'
  ].join('\n');

  const DEFAULT_DAILY_TARGET_URL =
    'https://www.zhipin.com/web/geek/jobs?query=%E5%85%BC%E8%81%8C%E5%85%AC%E4%BC%97%E5%8F%B7%E7%BC%96%E8%BE%91&city=100010000';

  const CITY_CODE_MAP = {
    北京: '101010100',
    全国: '100010000'
  };

  function parseSearchTasks(raw) {
    const text = String(raw || DEFAULT_SEARCH_KEYWORDS);
    const lines = text
      .split(/[\n;；]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const tasks = [];
    for (const line of lines) {
      let cityLabel = '北京';
      let query = line;
      const m = line.match(/^(北京|全国)\s*[:：]\s*(.+)$/);
      if (m) {
        cityLabel = m[1];
        query = m[2].trim();
      } else if (/兼职|远程|约稿|居家|自由撰稿/.test(line)) {
        cityLabel = '全国';
      }
      if (!query) continue;
      tasks.push({
        cityLabel,
        cityCode: CITY_CODE_MAP[cityLabel] || '101010100',
        query,
        label: `${cityLabel}·${query}`
      });
    }
    return tasks;
  }

  const DEFAULT_CONFIG = {
    // 运行模式: 'preview'（仅筛选标注，不自动投递） | 'auto'（筛选通过后自动投递）
    mode: 'preview',
    // 严格模式：标题未直接出现“公众号”时，JD 必须明确以公众号为核心且非短视频/直播为主
    strictMode: true,
    // 是否允许兼职（不限地域）
    allowPartTime: true,
    // 是否允许北京海淀区全职（当前默认关闭：先只投兼职，需要时可随时勾选开启）
    allowHaidianFullTime: false,
    // 行业方向限制：默认屏蔽医院/医美/房产/餐饮等偏门行业；若开启「仅限三大主赛道白名单」，未写明赛道的通用兼职也会被跳过
    restrictDomains: false,
    allowDomainAI: true,
    allowDomainInternet: true,
    allowDomainEducation: true,
    // 是否排除实习岗位
    excludeIntern: true,
    // 是否排除猎头岗位
    excludeHeadhunter: true,
    // 薪资与稿费下限：月综合至少 1000 元，单篇/单条至少 50 元（过滤 5元/10元/20元 廉价单）
    minMonthlySalary: 1000,
    minPerArticlePrice: 50,
    // 是否排除“较久未活跃”的 Boss（默认关闭，避免漏掉低频登录的兼职雇主）
    excludeInactiveBoss: false,
    // 是否开启同公司去重（同一家公司只投一次）
    dedupSameCompany: true,
    // 每日最大自动投递数
    dailyLimit: 30,
    // 每日定时自动打开指定页面并自动投递（最多 dailyLimit 个）
    dailyAutoEnabled: true,
    dailyAutoTime: '09:30',
    dailyAutoTargetUrl: DEFAULT_DAILY_TARGET_URL,
    // 默认自动向下滚动/翻页加载后续 Ajax 岗位
    autoNextPage: true,
    // 单次运行最大扫描岗位数（0 表示一直翻到底部）
    maxScanJobs: 300,
    // 多关键词轮巡时，每个关键词最多扫描岗位数（避免单个宽泛词耗时过长）
    maxJobsPerKeyword: 60,
    // 多关键词自动轮巡词表（每行一条，支持 北京:关键词 或 全国:关键词）
    searchKeywords: DEFAULT_SEARCH_KEYWORDS,
    // 每次投递间隔秒数（随机区间防风控）
    minDelaySec: 4,
    maxDelaySec: 8,
    // 可选：额外自定义排除词（逗号分隔）
    customExcludeKeywords: '',
    // 可选：AI 二次复核配置（默认关闭，纯本地规则即可稳定运行）
    aiJudge: {
      enabled: false,
      apiBase: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-4o-mini'
    }
  };

  // 标题直接命中公众号编辑/运营的强关键词
  const TITLE_STRONG_WECHAT_KEYWORDS = [
    '公众号',
    '微信公众号',
    '公号',
    '微信编辑',
    '微信运营',
    '微信文案',
    '微信内容',
    '微信排版',
    '微信主笔',
    '微信撰稿',
    '推文编辑',
    '推文写手'
  ];

  // 标题泛化但可能是公众号/内容/运营兼职的候选词
  const TITLE_CANDIDATE_EDITORIAL_KEYWORDS = [
    '新媒体编辑',
    '新媒体运营',
    '新媒体文案',
    '新媒体内容',
    '新媒体采编',
    '新媒体主笔',
    '自媒体运营',
    '自媒体编辑',
    '账号运营',
    '内容运营',
    '文案运营',
    '社媒运营',
    'ai运营',
    '兼职运营',
    '运营兼职',
    '线上运营',
    '远程运营',
    '内容编辑',
    '文字编辑',
    '文案编辑',
    '文案策划',
    '资深编辑',
    '执行编辑',
    '专题编辑',
    '主笔',
    '撰稿',
    '写手',
    '约稿',
    '供稿',
    'ai编辑',
    'ai内容',
    '科技编辑',
    '财经编辑',
    '商业编辑',
    '深度编辑'
  ];

  // 标题硬排除词（只要标题出现这些词，除非同时明确写了“公众号”，否则直接淘汰）
  const TITLE_HARD_EXCLUDE_KEYWORDS = [
    '主播', '直播', '带货', '中控', '场控', '助播',
    '剪辑', '后期', '摄影', '摄像', '拍摄', '编导', '导演', '达人', '出镜', '演员', '模特',
    '短视频', '抖音', '快手', '视频号', 'b站', 'bilibili', 'tiktok',
    '小红书', '微博运营', '知乎运营', '头条运营', '百家号',
    '投放', '信息流', '优化师', 'sem', 'seo', '买量', '推广', '地推', '拉新', '增长黑客',
    '销售', '电销', '网销', '客服', '售后', '商务', 'bd', '渠道', '招商', '加盟', '代理',
    '私域', '社群', '企微', '企业微信', '裂变', '电商店长', '电商运营', '淘宝', '天猫', '拼多多', '亚马逊', '跨境',
    '平面设计', '美工', '视觉设计', 'ui设计', 'ux', '插画', '原画', '动效',
    '前端', '后端', '全栈', 'java', 'python', 'c++', '算法', '开发工程师', '测试工程师', '运维', '产品经理',
    '人事', 'hr', '招聘', '行政', '前台', '财务', '会计', '出纳', '法务', '审计',
    '教务', '助教', '讲师', '老师', '班主任', '课程顾问', '咨询师', '导购', '店员', '厨师', '司机', '保安', '保洁'
  ];

  // 即使标题写了“公众号”，也绝对排除的明显非编辑/营销骗局词
  const ABSOLUTE_EXCLUDE_KEYWORDS = [
    '主播', '直播带货', '电销', '电话销售', '销售代表', '客服专员', '地推', '招代理', '刷单'
  ];

  // JD 中代表公众号核心职责的词
  const JD_WECHAT_CORE_KEYWORDS = [
    '公众号',
    '微信公众号',
    '公号',
    '微信推文',
    '微信文章',
    '微信排版',
    '微信编辑',
    '秀米',
    '135编辑器',
    '壹伴'
  ];

  // JD 中代表写作/编辑/排版核心动作的词
  const JD_EDITORIAL_ACTION_KEYWORDS = [
    '撰写', '撰稿', '写稿', '采编', '编辑', '排版', '推文', '选题', '原创文章', '长文', '深度稿', '约稿', '稿件', '文字功底', '文案撰写'
  ];

  // JD 中代表短视频/直播等非公众号重度杂项的词
  const JD_VIDEO_HEAVY_KEYWORDS = [
    '视频剪辑', 'pr', '剪映', 'ae', '拍摄剪辑', '出镜口播', '直播间', '千川', '抖加', '信息流投放', '小红书种草', '达人建联', '达人对接'
  ];

  // 兼职判定信号
  const PART_TIME_TITLE_KEYWORDS = [
    '兼职', '约稿', '撰稿人', '自由撰稿', '供稿', '外包', '远程', '居家', '线上兼职', '按篇', '按字'
  ];

  const PART_TIME_SALARY_REGEX = /(元\/天|元\/时|元\/小时|元\/篇|元\/次|元\/周|元\/千字|\/天|\/时|\/篇|\/次)/i;

  const PART_TIME_JD_POSITIVE = [
    '兼职', '不坐班', '无需坐班', '不用坐班', '远程办公', '居家办公', '线上办公',
    '可远程', '全远程', '远程', '居家', '按篇结算', '按篇计费', '按字数', '长期约稿', '自由撰稿', '稿费'
  ];

  const PART_TIME_JD_NEGATIVE = [
    '仅限全职', '不接受兼职', '不招兼职', '非兼职', '必须坐班', '全职坐班',
    '线下坐班', '需坐班', '需要坐班', '线下办公', '现场办公', '到岗办公'
  ];

  // 明显的“管理/对接外部兼职作者”误导句（属于全职岗位职责，不能把岗位本身误判为兼职）
  const JD_MANAGE_FREELANCER_REGEX = /(?:对接|管理|招募|统筹|审核|联络|维护|寻找|培养|核算|发放)(?:外部|线上)?(?:兼职|写手|作者|撰稿|稿费)[^，。；;\n]*/g;

  // 福利列表中的典型全职坐班信号
  const FULL_TIME_WELFARE_KEYWORDS = [
    '五险一金', '六险一金', '年终奖', '股票期权', '补充医疗', '带薪年假',
    '员工旅游', '定期体检', '餐补', '交通补助', '房补', '包住', '包吃', '加班补助'
  ];

  // JD 正文中的典型全职坐班信号
  const FULL_TIME_JD_SIGNALS = [
    '五险一金', '六险一金', '缴纳社保', '入职五险', '试用期', '转正',
    '朝九晚六', '早九晚六', '早9晚6', '9:00-18:00', '9:30-18:30', '大小周',
    '做五休二', '打卡', '考勤', '年终奖', '13薪', '14薪', '带薪年假', '全职'
  ];

  // 三大允许赛道词库（结合个人简历：AI/科技产业、互联网/大厂内容、教育/知识出版）
  const DOMAIN_KEYWORDS = {
    ai: {
      label: 'AI方向',
      keywords: [
        'ai', 'aigc', '大模型', 'llm', '人工智能', '具身智能', '机器人', '芯片', '半导体',
        '算力', '智能体', 'agent', 'chatgpt', 'claude', 'deepseek', '硬科技', '科技媒体',
        '前沿科技', '智能硬件', '自动驾驶', '科创', '科研', '数智'
      ]
    },
    internet: {
      label: '互联网方向',
      keywords: [
        '互联网', 'saas', '软件', '移动互联网', '云计算', '大数据', '数字化', '信息化',
        '科技互联网', '创投', '商业', '财经', '产业', '新媒体公司', '自媒体', '内容平台',
        '媒体', '传媒', '数码', '3c', '游戏', '开发者', '程序员', '技术社区', 'it服务',
        '互联网金融', '电商平台', '知乎', '播客', '职场', '读书', '商业评论'
      ]
    },
    education: {
      label: '教育方向',
      keywords: [
        '教育', '教培', '在线教育', '职业教育', 'it培训', '编程', 'k12', '素质教育',
        '留学', '考研', '考公', '公考', '成人教育', '家长', '亲子', '升学', '学科',
        '英语', '语文', '数学', '高校', '大学', '学术', '教研', '培训', '学习', '课程',
        '知识付费', '出版', '图书', '书评', '文化出版'
      ]
    }
  };

  // 偏门/与简历不匹配的垂直行业黑名单（命中公司名、行业或标题即一票否决）
  const EXCLUDED_INDUSTRY_KEYWORDS = [
    // 医疗/医院/医美/医药
    '医院', '医疗', '门诊', '诊所', '口腔', '牙科', '眼科', '妇产', '男科', '中医', '中医院',
    '医美', '整形', '美容院', '皮肤管理', '医药', '药企', '药房', '药店', '医疗器械',
    '体检', '康复', '护理', '保健品', '养生馆', '康养', '生物医药', '临床', '问诊',
    // 房产/装修/建材/物业
    '房产', '房地产', '置业', '物业', '家装', '装修', '建材', '卫浴', '家具', '家居卖场', '建筑工程',
    // 传统餐饮/酒店/旅游/婚庆/美业/零售门店
    '餐饮', '火锅', '奶茶', '酒店', '民宿', '旅游', '景区', '婚纱', '婚庆', '美发', '美甲',
    '足浴', '健身房', '宠物医院', '宠物店', '商超', '百货', '美容护肤', '化妆品店',
    // 重工业/农林牧渔/化工/物流/汽修
    '石油化工', '精细化工', '化工材料', '化工厂', '煤炭', '矿业', '钢铁', '冶金', '纺织', '服装厂', '农牧', '养殖', '饲料', '化肥',
    '农药', '兽药', '货运', '物流', '快递', '仓储', '汽修', '4s店', '驾校', '五金', '机械制造',
    // 偏门金融/玄学/婚恋/烟酒珠宝
    '催收', '网贷', '助贷', '典当', '保险代理', '寿险', '财险', '风水', '命理', '算命',
    '情感挽回', '相亲', '婚恋', '红娘', '殡葬', '白酒', '烟酒', '茶叶', '珠宝', '翡翠', '玉石', '古玩'
  ];

  // 北京海淀区常见商圈/地标补充（防止部分岗位只写了商圈没写“海淀”二字）
  const HAIDIAN_LANDMARKS = [
    '海淀', '中关村', '五道口', '上地', '西二旗', '西北旺', '清河', '学院路',
    '知春路', '魏公村', '苏州街', '万柳', '公主坟', '五棵松', '紫竹桥', '白石桥',
    '牡丹园', '北太平庄', '大钟寺', '双榆树', '人民大学', '北大', '清华', '西三旗',
    '永丰', '稻香湖', '温泉镇', '四季青', '田村', '甘家口', '航天桥', '花园桥', '车道沟', '北洼路'
  ];

  function normalizeText(str) {
    return String(str || '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function parseCustomExcludes(raw) {
    if (!raw) return [];
    return String(raw)
      .split(/[,，、;\n]+/)
      .map(s => s.trim().toLowerCase())
      .filter(Boolean);
  }

  function includesAny(text, list) {
    for (let i = 0; i < list.length; i++) {
      if (text.includes(list[i])) return list[i];
    }
    return null;
  }

  function countMatches(text, list) {
    let count = 0;
    for (let i = 0; i < list.length; i++) {
      if (text.includes(list[i])) count++;
    }
    return count;
  }

  function matchKeywordWithBoundary(text, kw) {
    if (/^[a-z0-9]+$/i.test(kw) && kw.length <= 3) {
      const re = new RegExp(`(^|[^a-z0-9])${kw}([^a-z0-9]|$)`, 'i');
      return re.test(text);
    }
    return text.includes(kw);
  }

  function matchAnyDomainKeyword(text, keywords) {
    for (let i = 0; i < keywords.length; i++) {
      if (matchKeywordWithBoundary(text, keywords[i])) return keywords[i];
    }
    return null;
  }

  /**
   * 检测岗位所属方向标签（AI方向 / 互联网方向 / 教育方向）
   */
  function detectDomains(job) {
    const combined = normalizeText([
      job.jobName,
      job.brandName,
      job.brandIndustry,
      job.jobDescription,
      (job.skills || []).join(' '),
      (job.jobLabels || []).join(' ')
    ].join(' '));

    const matched = [];
    if (matchAnyDomainKeyword(combined, DOMAIN_KEYWORDS.ai.keywords)) {
      matched.push({ key: 'ai', label: DOMAIN_KEYWORDS.ai.label });
    }
    if (matchAnyDomainKeyword(combined, DOMAIN_KEYWORDS.internet.keywords)) {
      matched.push({ key: 'internet', label: DOMAIN_KEYWORDS.internet.label });
    }
    if (matchAnyDomainKeyword(combined, DOMAIN_KEYWORDS.education.keywords)) {
      matched.push({ key: 'education', label: DOMAIN_KEYWORDS.education.label });
    }
    return matched;
  }

  function isAIDirection(job) {
    return detectDomains(job).some((d) => d.key === 'ai');
  }

  /**
   * 评估行业方向是否符合要求（排除医院等偏门行业 + 限制在已开启的主赛道）
   */
  function evaluateDomain(job, cfg, stage = 'detail') {
    const headerText = normalizeText([
      job.jobName,
      job.brandName,
      job.brandIndustry
    ].join(' '));

    // 1. 偏门行业一票否决（标题/公司名/公司行业命中即直接淘汰）
    const excludedHit = includesAny(headerText, EXCLUDED_INDUSTRY_KEYWORDS);
    if (excludedHit) {
      return {
        pass: false,
        domainTags: [],
        reason: `偏门行业跳过（含「${excludedHit}」）`
      };
    }

    // 终审阶段同时检查 JD 是否明显属于医院/医美等偏门行业
    if (stage === 'detail' && job.jobDescription) {
      const jdText = normalizeText(job.jobDescription);
      const jdExHit = includesAny(jdText, [
        '医院', '门诊', '诊所', '口腔医院', '医美', '整形', '美容院', '医药代表',
        '医疗器械', '保健品', '风水', '算命', '催收', '白酒', '房地产销售', '房产中介'
      ]);
      if (jdExHit) {
        return {
          pass: false,
          domainTags: [],
          reason: `JD 属偏门行业跳过（含「${jdExHit}」）`
        };
      }
    }

    const detected = detectDomains(job);
    const allowedKeys = new Set();
    if (cfg.allowDomainAI) allowedKeys.add('ai');
    if (cfg.allowDomainInternet) allowedKeys.add('internet');
    if (cfg.allowDomainEducation) allowedKeys.add('education');

    const allowedMatched = detected.filter((d) => allowedKeys.has(d.key));
    const domainTags = allowedMatched.map((d) => d.label);

    if (!cfg.restrictDomains) {
      return { pass: true, domainTags, reason: '' };
    }

    // 列表初筛阶段如果尚未读 JD，先不因“暂未出现赛道词”误杀，等终审结合 JD 判定
    if (stage === 'list') {
      return { pass: true, domainTags, reason: '' };
    }

    if (domainTags.length === 0) {
      const allowedNames = [
        cfg.allowDomainAI ? 'AI' : '',
        cfg.allowDomainInternet ? '互联网' : '',
        cfg.allowDomainEducation ? '教育' : ''
      ].filter(Boolean).join('/');
      return {
        pass: false,
        domainTags: [],
        reason: `非${allowedNames || '目标'}方向，跳过`
      };
    }

    return { pass: true, domainTags, reason: '' };
  }

  /**
   * 检测是否为明确的全职坐班岗位（防止外地全职混入兼职）
   */
  function detectFullTimeOnSite(job) {
    const title = normalizeText(job.jobName);
    const salary = normalizeText(job.salary);
    const jd = normalizeText(job.jobDescription);
    const welfare = normalizeText((job.welfareList || []).join(' '));

    const explicitPartTimeTitle = Boolean(includesAny(title, PART_TIME_TITLE_KEYWORDS));
    const hasPartTimeSalary = PART_TIME_SALARY_REGEX.test(salary);

    // 1. 标题明确写全职/坐班，且没写兼职/远程
    if (!explicitPartTimeTitle && (title.includes('全职') || title.includes('坐班'))) {
      return '标题标明全职/坐班';
    }
    // 2. 薪资带 13薪/14薪 等年薪制
    if (/·\d+薪/.test(salary)) {
      return `薪资含年薪制（${job.salary}）`;
    }
    // 3. 福利标签含五险一金/年终奖/带薪年假等全职福利
    // 注意：Boss直聘常自动把公司默认福利挂到兼职岗上，因此仅在非兼职标题、非按天/篇计价、且非 2-4K 低月薪兼职区间时判定为全职
    const kMatchForWelfare = salary.match(/(\d+(?:\.\d+)?)\s*(?:[-~至到]\s*(\d+(?:\.\d+)?))?\s*k/);
    const mMatchForWelfare = salary.match(/(\d+(?:\.\d+)?)\s*(?:[-~至到]\s*(\d+(?:\.\d+)?))?\s*元\s*\/?\s*月/);
    const monthlyHi = kMatchForWelfare
      ? Math.max(parseFloat(kMatchForWelfare[1]), kMatchForWelfare[2] ? parseFloat(kMatchForWelfare[2]) : parseFloat(kMatchForWelfare[1])) * 1000
      : mMatchForWelfare
      ? Math.max(parseFloat(mMatchForWelfare[1]), mMatchForWelfare[2] ? parseFloat(mMatchForWelfare[2]) : parseFloat(mMatchForWelfare[1]))
      : 0;
    const isLowMonthlyPartTimeRange = monthlyHi >= 1000 && monthlyHi <= 4500;

    const welfareHit = includesAny(welfare, FULL_TIME_WELFARE_KEYWORDS);
    if (welfareHit && !explicitPartTimeTitle && !hasPartTimeSalary && !isLowMonthlyPartTimeRange) {
      return `含全职福利「${welfareHit}」`;
    }
    // 4. JD 含明确拒绝兼职或必须坐班（先剔除“无需坐班/不需要坐班/不坐班”防止子串误匹配）
    const jdForNegCheck = jd.replace(/(?:无需|不需要|不用|不必|无须)坐班/g, '');
    const negHit = includesAny(jdForNegCheck, PART_TIME_JD_NEGATIVE);
    if (negHit) {
      return `JD 标明「${negHit}」`;
    }
    // 5. JD 含五险一金/试用期/朝九晚六/打卡考勤等全职坐班信号（标题未明确写兼职/远程时）
    if (!explicitPartTimeTitle && !hasPartTimeSalary) {
      const ftJdHit = includesAny(jd, FULL_TIME_JD_SIGNALS);
      if (ftJdHit) {
        return `JD 含全职坐班信号「${ftJdHit}」`;
      }
    }
    // 6. 薪资为典型全职月薪（>= 5K）且标题与标签均无兼职/远程线索（仅在初筛或 JD 无明确远程/不坐班时判定）
    const kMatch = salary.match(/(\d+(?:\.\d+)?)\s*(?:[-~至到]\s*(\d+(?:\.\d+)?))?\s*k/);
    if (kMatch && !explicitPartTimeTitle) {
      const hiK = Math.max(parseFloat(kMatch[1]), kMatch[2] ? parseFloat(kMatch[2]) : parseFloat(kMatch[1]));
      const labels = normalizeText([...(job.jobLabels || []), ...(job.skills || [])].join(' '));
      const hasLabelPt = labels.includes('兼职') || labels.includes('远程') || labels.includes('居家');
      const cleanedJd = jd.replace(JD_MANAGE_FREELANCER_REGEX, '');
      const hasStrongRemoteJd = Boolean(includesAny(cleanedJd, ['不坐班', '无需坐班', '不用坐班', '远程办公', '居家办公', '可远程', '全远程', '招聘兼职', '可兼职', '支持兼职']));
      if (hiK >= 5 && !hasLabelPt && !hasStrongRemoteJd) {
        return `常规全职月薪（${job.salary}）`;
      }
    }
    return '';
  }

  /**
   * 判定工作性质（兼职 vs 全职）及地域（北京海淀）
   * 铁律：任何外地全职（非北京且非明确兼职/远程）全部直接筛掉！
   */
  function evaluateWorkTypeAndLocation(job, cfg) {
    const title = normalizeText(job.jobName);
    const salary = normalizeText(job.salary);
    const jd = normalizeText(job.jobDescription);
    const cleanedJd = jd.replace(JD_MANAGE_FREELANCER_REGEX, '');
    const labels = normalizeText([...(job.jobLabels || []), ...(job.skills || [])].join(' '));
    const city = normalizeText(job.cityName || job.city);
    const district = normalizeText(job.areaDistrict);
    const business = normalizeText(job.businessDistrict);
    const address = normalizeText(job.address);
    const fullLoc = [city, district, business, address].filter(Boolean).join(' ');
    const isBeijing = city.includes('北京') || fullLoc.includes('北京');

    // 1. 先检查是否为明确的全职坐班岗位
    const fullTimeSignal = detectFullTimeOnSite(job);

    // 2. 检测兼职信号（排除“管理/对接兼职写手”等误导词）
    const hasPartTimeTitle = Boolean(includesAny(title, PART_TIME_TITLE_KEYWORDS));
    const hasPartTimeSalary = PART_TIME_SALARY_REGEX.test(salary);
    const hasPartTimeLabel = labels.includes('兼职') || labels.includes('远程') || labels.includes('居家');
    const hasPartTimeJd = Boolean(includesAny(cleanedJd, PART_TIME_JD_POSITIVE));
    const hasNoPartTimeJd = Boolean(
      includesAny(jd.replace(/(?:无需|不需要|不用|不必|无须)坐班/g, ''), PART_TIME_JD_NEGATIVE)
    );

    const isPartTime =
      !hasNoPartTimeJd &&
      !fullTimeSignal &&
      (hasPartTimeTitle || hasPartTimeSalary || hasPartTimeLabel || hasPartTimeJd);

    if (isPartTime) {
      if (!cfg.allowPartTime) {
        return { pass: false, workType: 'part_time', reason: '已关闭兼职岗位投递' };
      }
      return {
        pass: true,
        workType: 'part_time',
        locationTag: '兼职·不限地区',
        reason: '命中兼职/约稿/远程岗位'
      };
    }

    // 3. 非兼职 => 按全职处理：外地全职一律直接筛掉！
    if (!isBeijing) {
      const displayCity = job.cityName || job.address || '外地';
      const detailHint = fullTimeSignal ? `，${fullTimeSignal}` : '';
      return {
        pass: false,
        workType: 'full_time',
        reason: `外地全职跳过（${displayCity}${detailHint}）`
      };
    }

    if (!cfg.allowHaidianFullTime) {
      return { pass: false, workType: 'full_time', reason: '已关闭全职岗位投递' };
    }

    const isHaidian =
      district.includes('海淀') ||
      address.includes('海淀') ||
      Boolean(includesAny(business, HAIDIAN_LANDMARKS)) ||
      Boolean(includesAny(address, HAIDIAN_LANDMARKS));

    if (!isHaidian) {
      const displayArea = [job.cityName, job.areaDistrict, job.businessDistrict].filter(Boolean).join('-') || '非海淀区';
      return {
        pass: false,
        workType: 'full_time',
        reason: `全职非北京海淀区（${displayArea}）`
      };
    }

    return {
      pass: true,
      workType: 'full_time',
      locationTag: '海淀全职',
      reason: '命中北京市海淀区全职'
    };
  }

  /**
   * 薪资与稿费下限审核：
   * - 月综合至少达到 cfg.minMonthlySalary（默认 2000 元/月）
   * - 单条/单篇/单次/千字报价低于 cfg.minPerArticlePrice（默认 50 元，过滤 5元/10元/20元 廉价单）直接跳过
   */
  function evaluateSalary(job, cfg, stage = 'detail') {
    const minMonthly = Number(cfg.minMonthlySalary) || 0;
    const minUnit = Number(cfg.minPerArticlePrice) || 0;
    if (minMonthly <= 0 && minUnit <= 0) {
      return { pass: true, reason: '' };
    }

    const salaryRaw = String(job.salary || '').trim();
    const jdRaw = stage === 'detail' ? String(job.jobDescription || '') : '';

    // 判断薪资栏本身是否已明确标出合格月薪（如 2-3K、2000-3000元/月）
    let headerMonthlyHi = null;
    if (salaryRaw) {
      const hk = salaryRaw.match(/(\d+(?:\.\d+)?)\s*(?:[-~至到]\s*(\d+(?:\.\d+)?))?\s*[kK]/);
      const hm = salaryRaw.match(/(\d+(?:\.\d+)?)\s*(?:[-~至到]\s*(\d+(?:\.\d+)?))?\s*元\s*\/?\s*月/);
      if (hk) {
        headerMonthlyHi = Math.max(parseFloat(hk[1]), hk[2] ? parseFloat(hk[2]) : parseFloat(hk[1])) * 1000;
      } else if (hm) {
        headerMonthlyHi = Math.max(parseFloat(hm[1]), hm[2] ? parseFloat(hm[2]) : parseFloat(hm[1]));
      }
    }

    // 1. 检查单条/单篇/单次/千字低价（如“5元/篇”“10元一条”“单条20元”“15元/千字”）
    // 若薪资栏已明确给出 >= minMonthly 的月薪（如 2-3K / 2000-3000元/月），则跳过 JD 里的单篇小额奖金词，避免误杀
    if (minUnit > 0) {
      const unitCheckText =
        headerMonthlyHi !== null && headerMonthlyHi >= minMonthly ? salaryRaw : `${salaryRaw} ${jdRaw}`;
      const unitPatterns = [
        /(\d+(?:\.\d+)?)\s*(?:[-~至到]\s*(\d+(?:\.\d+)?))?\s*(?:元|块|rmb|￥)\s*(?:\/|每|一)?\s*(?:篇|条|次|稿|千字)/gi,
        /(?:单条|单篇|每篇|每条|一篇|一条|每稿)\s*(?:约|仅|给|发|为|[:：])?\s*(\d+(?:\.\d+)?)\s*(?:[-~至到]\s*(\d+(?:\.\d+)?))?\s*(?:元|块)/gi
      ];
      let highestUnitFound = null;
      for (const re of unitPatterns) {
        let m;
        while ((m = re.exec(unitCheckText)) !== null) {
          const v1 = parseFloat(m[1]);
          const v2 = m[2] ? parseFloat(m[2]) : v1;
          const hi = Math.max(v1, v2);
          if (!Number.isNaN(hi)) {
            if (highestUnitFound === null || hi > highestUnitFound) {
              highestUnitFound = hi;
            }
          }
        }
      }
      if (highestUnitFound !== null && highestUnitFound < minUnit) {
        return {
          pass: false,
          reason: `单篇/单条报价过低（最高${highestUnitFound}元 < ${minUnit}元）`
        };
      }
    }

    // 2. 检查 Boss 薪资栏中的月薪 / 日薪 / 周薪 / 时薪
    if (minMonthly > 0 && salaryRaw) {
      // 2a. K 计价（如 1-1.5K、1-2K、3-5K·13薪）
      const kMatch = salaryRaw.match(/(\d+(?:\.\d+)?)\s*(?:[-~至到]\s*(\d+(?:\.\d+)?))?\s*[kK]/);
      if (kMatch) {
        const hi = Math.max(parseFloat(kMatch[1]), kMatch[2] ? parseFloat(kMatch[2]) : parseFloat(kMatch[1])) * 1000;
        if (hi < minMonthly) {
          return { pass: false, reason: `月薪过低（${salaryRaw} < ${minMonthly}元/月）` };
        }
      }

      // 2b. 元/月（如 800-1500元/月、1000元/月）
      const mMatch = salaryRaw.match(/(\d+(?:\.\d+)?)\s*(?:[-~至到]\s*(\d+(?:\.\d+)?))?\s*元\s*\/?\s*月/);
      if (mMatch) {
        const hi = Math.max(parseFloat(mMatch[1]), mMatch[2] ? parseFloat(mMatch[2]) : parseFloat(mMatch[1]));
        if (hi < minMonthly) {
          return { pass: false, reason: `月薪过低（${salaryRaw} < ${minMonthly}元/月）` };
        }
      }

      // 2c. 元/天 或 元/日（按兼职月均 22 天折算）
      const dMatch = salaryRaw.match(/(\d+(?:\.\d+)?)\s*(?:[-~至到]\s*(\d+(?:\.\d+)?))?\s*元\s*\/?\s*(?:天|日)/);
      if (dMatch) {
        const hiDaily = Math.max(parseFloat(dMatch[1]), dMatch[2] ? parseFloat(dMatch[2]) : parseFloat(dMatch[1]));
        const estMonth = Math.round(hiDaily * 22);
        if (estMonth < minMonthly) {
          return { pass: false, reason: `日薪折算月综合不足${minMonthly}元（${salaryRaw}）` };
        }
      }

      // 2d. 元/周（按 4.3 周/月折算）
      const wMatch = salaryRaw.match(/(\d+(?:\.\d+)?)\s*(?:[-~至到]\s*(\d+(?:\.\d+)?))?\s*元\s*\/?\s*周/);
      if (wMatch) {
        const hiWeekly = Math.max(parseFloat(wMatch[1]), wMatch[2] ? parseFloat(wMatch[2]) : parseFloat(wMatch[1]));
        const estMonth = Math.round(hiWeekly * 4.3);
        if (estMonth < minMonthly) {
          return { pass: false, reason: `周薪折算月综合不足${minMonthly}元（${salaryRaw}）` };
        }
      }

      // 2e. 元/时 或 元/小时（按兼职每天 3 小时 × 22 天 = 66 小时折算）
      const hMatch = salaryRaw.match(/(\d+(?:\.\d+)?)\s*(?:[-~至到]\s*(\d+(?:\.\d+)?))?\s*元\s*\/?\s*(?:小时|时)/);
      if (hMatch) {
        const hiHourly = Math.max(parseFloat(hMatch[1]), hMatch[2] ? parseFloat(hMatch[2]) : parseFloat(hMatch[1]));
        const estMonth = Math.round(hiHourly * 66);
        if (estMonth < minMonthly) {
          return { pass: false, reason: `时薪折算月综合不足${minMonthly}元（${salaryRaw}）` };
        }
      }
    }

    // 3. 终审阶段：检查 JD 正文中明确写死的低价月薪（如“每月800元”“500-1200元/月”）
    if (minMonthly > 0 && jdRaw) {
      const jdMonthPatterns = [
        /(\d+(?:\.\d+)?)\s*(?:[-~至到]\s*(\d+(?:\.\d+)?))?\s*元\s*\/\s*月/gi,
        /(?:每月|月薪|月结|保底|月度)\s*(?:约|为|[:：])?\s*(\d+(?:\.\d+)?)\s*(?:[-~至到]\s*(\d+(?:\.\d+)?))?\s*元/gi
      ];
      let highestJdMonth = null;
      for (const re of jdMonthPatterns) {
        let m;
        while ((m = re.exec(jdRaw)) !== null) {
          const v1 = parseFloat(m[1]);
          const v2 = m[2] ? parseFloat(m[2]) : v1;
          const hi = Math.max(v1, v2);
          if (!Number.isNaN(hi)) {
            if (highestJdMonth === null || hi > highestJdMonth) {
              highestJdMonth = hi;
            }
          }
        }
      }
      if (highestJdMonth !== null && highestJdMonth < minMonthly) {
        return {
          pass: false,
          reason: `JD 月薪过低（最高${highestJdMonth}元 < ${minMonthly}元/月）`
        };
      }
    }

    return { pass: true, reason: '' };
  }

  /**
   * 阶段一：列表初筛（无需点击 JD 即可快速排除明显无关岗位，减少无效点击）
   * 返回 { pass: boolean, needsDetail: boolean, reason: string, stage: 'list' }
   */
  function preFilterJob(job, config) {
    const cfg = { ...DEFAULT_CONFIG, ...(config || {}) };
    const title = normalizeText(job.jobName);
    const customExcludes = parseCustomExcludes(cfg.customExcludeKeywords);

    if (!title) {
      return { pass: false, needsDetail: false, reason: '岗位标题为空', stage: 'list' };
    }

    // 1. 绝对排除词 & 自定义排除词
    const absHit = includesAny(title, ABSOLUTE_EXCLUDE_KEYWORDS);
    if (absHit) {
      return { pass: false, needsDetail: false, reason: `标题含排除词「${absHit}」`, stage: 'list' };
    }
    const customHit = includesAny(title, customExcludes);
    if (customHit) {
      return { pass: false, needsDetail: false, reason: `命中自定义排除词「${customHit}」`, stage: 'list' };
    }

    // 2. 实习 / 猎头 / 活跃度 / 偏门行业排除
    if (cfg.excludeIntern && (title.includes('实习') || normalizeText(job.experienceName).includes('实习'))) {
      return { pass: false, needsDetail: false, reason: '实习岗位跳过', stage: 'list' };
    }
    if (cfg.excludeHeadhunter && job.isHeadhunter) {
      return { pass: false, needsDetail: false, reason: '猎头岗位跳过', stage: 'list' };
    }
    if (cfg.excludeInactiveBoss && job.activeTimeStr && job.activeTimeStr.includes('较久未活跃')) {
      return { pass: false, needsDetail: false, reason: 'Boss 较久未活跃', stage: 'list' };
    }
    const preDomain = evaluateDomain(job, cfg, 'list');
    if (!preDomain.pass) {
      return { pass: false, needsDetail: false, reason: preDomain.reason, stage: 'list' };
    }
    const preSalary = evaluateSalary(job, cfg, 'list');
    if (!preSalary.pass) {
      return { pass: false, needsDetail: false, reason: preSalary.reason, stage: 'list' };
    }

    // 3. 岗位方向初筛：公众号编辑、新媒体/内容/账号/AI 运营兼职均可
    const strongHit = includesAny(title, TITLE_STRONG_WECHAT_KEYWORDS);
    const candidateHit = includesAny(title, TITLE_CANDIDATE_EDITORIAL_KEYWORDS);
    const hasPartTimeHintInTitle = Boolean(includesAny(title, PART_TIME_TITLE_KEYWORDS));
    const isPartTimeOpsTitle =
      hasPartTimeHintInTitle && (title.includes('运营') || title.includes('编辑') || title.includes('文案'));

    if (!strongHit) {
      // 标题没有直接写“公众号”，先检查是否命中硬排除词（兼职运营允许包含小红书/知乎/头条/私域/社群多平台运营）
      const hardEx = includesAny(title, TITLE_HARD_EXCLUDE_KEYWORDS);
      const multiPlatformOpsAllowed =
        isPartTimeOpsTitle && ['小红书', '知乎运营', '头条运营', '百家号', '私域', '社群'].includes(hardEx);
      if (hardEx && !multiPlatformOpsAllowed) {
        return { pass: false, needsDetail: false, reason: `非目标运营/编辑岗位（含「${hardEx}」）`, stage: 'list' };
      }
      if (!candidateHit && !isPartTimeOpsTitle) {
        return { pass: false, needsDetail: false, reason: '标题与公众号/运营编辑无关', stage: 'list' };
      }
    }

    // 4. 地域/兼职初筛：外地且已有明显全职信号（五险一金/13薪/常规高月薪且无兼职词）直接在列表层筛掉，不浪费点击
    const locPreview = evaluateWorkTypeAndLocation(job, cfg);
    if (!locPreview.pass) {
      const cityStr = normalizeText([job.cityName, job.city, job.address].join(' '));
      const isBeijing = cityStr.includes('北京');
      const fullTimeSignal = detectFullTimeOnSite(job);

      if (!isBeijing && fullTimeSignal) {
        return { pass: false, needsDetail: false, reason: locPreview.reason, stage: 'list' };
      }

      // 若未发现全职信号且属于公众号/运营/编辑候选词，允许点开 JD 核实是否支持兼职/远程
      const worthCheckPartTimeInJd =
        cfg.allowPartTime && !fullTimeSignal && (Boolean(strongHit) || Boolean(candidateHit) || isPartTimeOpsTitle);
      if (worthCheckPartTimeInJd) {
        return {
          pass: true,
          needsDetail: true,
          reason: '展开 JD 核实是否支持兼职/远程',
          stage: 'list'
        };
      }
      return { pass: false, needsDetail: false, reason: locPreview.reason, stage: 'list' };
    }

    return {
      pass: true,
      needsDetail: true,
      reason: strongHit ? `标题命中「${strongHit}」，待核实 JD` : `候选编辑岗位「${candidateHit}」，待核实 JD`,
      stage: 'list'
    };
  }

  /**
   * 阶段二：完整终审（结合 JD 正文 postDescription、详细地址 location/address 严格判定）
   * 返回 { pass: boolean, reason: string, workType: string, locationTag: string, isAI: boolean, score: number }
   */
  function evaluateJob(job, config) {
    const cfg = { ...DEFAULT_CONFIG, ...(config || {}) };
    const pre = preFilterJob(job, cfg);
    if (!pre.pass) {
      return {
        pass: false,
        reason: pre.reason,
        workType: 'unknown',
        locationTag: '',
        isAI: isAIDirection(job),
        score: 0
      };
    }

    const title = normalizeText(job.jobName);
    const jd = normalizeText(job.jobDescription);
    const combined = `${title} ${jd}`;
    const customExcludes = parseCustomExcludes(cfg.customExcludeKeywords);

    // 1. 自定义排除词（检查 JD）
    const customJdHit = includesAny(jd, customExcludes);
    if (customJdHit) {
      return {
        pass: false,
        reason: `JD 含自定义排除词「${customJdHit}」`,
        workType: 'unknown',
        locationTag: '',
        isAI: isAIDirection(job),
        score: 0
      };
    }

    // 2. 先判定工作性质与地域（兼职 vs 全职）
    const locRes = evaluateWorkTypeAndLocation(job, cfg);
    if (!locRes.pass) {
      return {
        pass: false,
        reason: locRes.reason,
        workType: locRes.workType,
        locationTag: '',
        domainTags: [],
        isAI: isAIDirection(job),
        score: 0
      };
    }

    // 3. 终审：岗位职责核验
    // - 兼职岗位：放宽为「公众号编辑 + 各类新媒体/内容/账号/AI运营兼职」均可投，只拦纯剪辑/直播/带货
    // - 全职岗位：严格要求必须明确聚焦公众号编辑/撰稿/排版
    const strongTitleHit = includesAny(title, TITLE_STRONG_WECHAT_KEYWORDS);
    const jdWechatHit = includesAny(jd, JD_WECHAT_CORE_KEYWORDS);
    const jdEditorialCount = countMatches(jd, JD_EDITORIAL_ACTION_KEYWORDS);
    const jdVideoHeavyCount = countMatches(jd, JD_VIDEO_HEAVY_KEYWORDS);
    const isPartTimeJob = locRes.workType === 'part_time';

    if (!isPartTimeJob) {
      if (!strongTitleHit && !jdWechatHit) {
        return {
          pass: false,
          reason: '全职岗位标题与 JD 均未提及公众号',
          workType: locRes.workType,
          locationTag: '',
          domainTags: [],
          isAI: isAIDirection(job),
          score: 0
        };
      }
      if (!strongTitleHit && cfg.strictMode) {
        if (jdEditorialCount === 0) {
          return {
            pass: false,
            reason: 'JD 虽提公众号但无编辑/撰稿/排版职责',
            workType: locRes.workType,
            locationTag: '',
            domainTags: [],
            isAI: isAIDirection(job),
            score: 0
          };
        }
        if (jdVideoHeavyCount >= 2 && countMatches(jd, ['公众号', '微信公众号', '公号']) < 2) {
          return {
            pass: false,
            reason: 'JD 以短视频/直播/投放为主，非纯公众号编辑',
            workType: locRes.workType,
            locationTag: '',
            domainTags: [],
            isAI: isAIDirection(job),
            score: 0
          };
        }
      }
    }

    // 无论兼职还是全职，如果 JD 完全是直播/剪辑/拍摄为主且毫无文字/运营职责，拦截
    if (jd && jdVideoHeavyCount >= 3 && jdEditorialCount === 0 && !jd.includes('运营')) {
      return {
        pass: false,
        reason: 'JD 实际为短视频/直播剪辑岗位，跳过',
        workType: locRes.workType,
        locationTag: '',
        domainTags: [],
        isAI: isAIDirection(job),
        score: 0
      };
    }

    // 4. 终审：行业方向核验（排除医院/医美/房产等偏门行业）
    const domainRes = evaluateDomain(job, cfg, 'detail');
    if (!domainRes.pass) {
      return {
        pass: false,
        reason: domainRes.reason,
        workType: locRes.workType,
        locationTag: locRes.locationTag,
        domainTags: [],
        isAI: false,
        score: 0
      };
    }

    // 5. 终审：薪资与单条稿费下限（月综合 >= 2000，拒绝 5元/10元/20元 廉价单）
    const salaryRes = evaluateSalary(job, cfg, 'detail');
    if (!salaryRes.pass) {
      return {
        pass: false,
        reason: salaryRes.reason,
        workType: locRes.workType,
        locationTag: locRes.locationTag,
        domainTags: domainRes.domainTags,
        isAI: domainRes.domainTags.includes('AI方向'),
        score: 0
      };
    }

    const aiFlag = domainRes.domainTags.includes('AI方向');
    const domainStr = domainRes.domainTags.length ? ` · ${domainRes.domainTags.join('/')}` : '';
    let score = 80;
    if (strongTitleHit) score += 10;
    if (jdWechatHit) score += 5;
    if (aiFlag) score += 5;

    return {
      pass: true,
      reason: `${locRes.locationTag}${domainStr} · ${
        strongTitleHit
          ? `标题命中「${strongTitleHit}」`
          : jdWechatHit
          ? 'JD明确公众号编辑'
          : '运营/内容兼职符合'
      }`,
      workType: locRes.workType,
      locationTag: locRes.locationTag,
      domainTags: domainRes.domainTags,
      isAI: aiFlag,
      score: Math.min(100, score)
    };
  }

  function buildJobFingerprint(job) {
    const brand = normalizeText(job.brandName);
    const title = normalizeText(job.jobName);
    return brand && title ? `${brand}::${title}` : '';
  }

  return {
    DEFAULT_CONFIG,
    DEFAULT_SEARCH_KEYWORDS,
    DEFAULT_DAILY_TARGET_URL,
    parseSearchTasks,
    buildJobFingerprint,
    preFilterJob,
    evaluateJob,
    evaluateWorkTypeAndLocation,
    evaluateDomain,
    evaluateSalary,
    detectDomains,
    isAIDirection
  };
});
