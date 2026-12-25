const assert = require('assert');
const Filter = require('../src/filter-engine.js');

const cfgPartTimeOnly = { ...Filter.DEFAULT_CONFIG };
const cfgWithFullTime = { ...Filter.DEFAULT_CONFIG, allowHaidianFullTime: true };

// 1. 先验证默认配置（仅兼职模式：不投任何全职，只投兼职公众号运营/AI编辑）
assert.strictEqual(cfgPartTimeOnly.allowPartTime, true, '默认应开启兼职');
assert.strictEqual(cfgPartTimeOnly.allowHaidianFullTime, false, '默认应关闭全职');

const partTimeOnlyCases = [
  {
    name: '[默认仅兼职] 北京海淀全职 AI 公众号编辑 -> 已关闭全职，应当跳过',
    job: {
      jobName: 'AI公众号运营编辑',
      salary: '15-22K',
      cityName: '北京',
      areaDistrict: '海淀区',
      jobDescription: '负责AI科技类微信公众号日常选题、深度长文撰写、秀米排版，全职坐班。'
    },
    expectPass: false
  },
  {
    name: '[默认仅兼职] 兼职AI编辑（全国远程）-> 应当通过',
    job: {
      jobName: '兼职AI编辑',
      salary: '300-500元/篇',
      cityName: '杭州',
      areaDistrict: '西湖区',
      jobDescription: '远程兼职，负责AI大模型科技公众号深度文章撰写与排版。'
    },
    expectPass: true
  },
  {
    name: '[默认仅兼职] 标题去掉兼职（AI编辑），但JD写明远程兼职公众号 -> 应当通过',
    job: {
      jobName: 'AI编辑',
      salary: '面议',
      cityName: '上海',
      areaDistrict: '浦东新区',
      jobDescription: '支持远程兼职、按篇结算稿费，负责AI行业微信公众号原创文章撰写。'
    },
    expectPass: true
  },
  {
    name: '[薪资拦截] 单条10-20元廉价公众号写手（薪资栏）-> 应当拒绝',
    job: {
      jobName: '兼职公众号写手',
      salary: '10-20元/篇',
      cityName: '深圳',
      areaDistrict: '南山区',
      jobDescription: '远程兼职，负责AI科技公众号推文撰写。'
    },
    expectPass: false
  },
  {
    name: '[薪资拦截] 薪资写面议但JD里藏着“单条5元/10元” -> 应当拒绝',
    job: {
      jobName: '兼职公众号运营',
      salary: '面议',
      cityName: '广州',
      areaDistrict: '天河区',
      jobDescription: '互联网科技公众号兼职编辑，居家办公，单条5-15元，多劳多得。'
    },
    expectPass: false
  },
  {
    name: '[薪资拦截] 月薪500-800元/月不足1000 -> 应当拒绝',
    job: {
      jobName: '兼职公众号运营',
      salary: '500-800元/月',
      cityName: '北京',
      areaDistrict: '海淀区',
      jobDescription: '教育类公众号远程兼职运营排版。'
    },
    expectPass: false
  },
  {
    name: '[薪资放行] 月薪1200-1800元/月超过1000的兼职公众号运营 -> 应当通过',
    job: {
      jobName: '兼职公众号运营',
      salary: '1200-1800元/月',
      cityName: '北京',
      areaDistrict: '朝阳区',
      jobDescription: '教育类公众号远程兼职运营排版。'
    },
    expectPass: true
  },
  {
    name: '[运营兼职放行] 1500-2500元/月 兼职新媒体运营（未在JD写公众号三个字）-> 应当通过',
    job: {
      jobName: '兼职新媒体运营',
      salary: '1500-2500元/月',
      cityName: '杭州',
      areaDistrict: '西湖区',
      jobDescription: '远程办公，负责公司自媒体账号日常内容运营、文章更新和粉丝互动。'
    },
    expectPass: true
  },
  {
    name: '[运营兼职放行] 1-2K 线上运营兼职（自媒体/AI方向）-> 应当通过',
    job: {
      jobName: '线上运营兼职',
      salary: '1-2K',
      cityName: '上海',
      areaDistrict: '徐汇区',
      jobDescription: '居家兼职，负责AI工具账号日常运营与内容发布。'
    },
    expectPass: true
  },
  {
    name: '[薪资拦截] 日薪20-30元/天折算月综合不足1000 -> 应当拒绝',
    job: {
      jobName: '兼职公众号编辑',
      salary: '20-30元/天',
      cityName: '成都',
      areaDistrict: '高新区',
      jobDescription: '互联网公众号兼职写稿排版。'
    },
    expectPass: false
  },
  {
    name: '[薪资放行] 月综合2500-4000元/月兼职AI公众号运营 -> 应当通过',
    job: {
      jobName: '兼职AI公众号运营',
      salary: '2500-4000元/月',
      cityName: '杭州',
      areaDistrict: '余杭区',
      jobDescription: '远程兼职，负责AI工具测评与大模型公众号文章撰写。'
    },
    expectPass: true
  },
  {
    name: '[2000-3000兼职放行] 外地2-3K通用兼职公众号编辑（未写具体赛道但非偏门、挂公司默认五险一金）-> 应当通过',
    job: {
      jobName: '公众号编辑',
      brandName: '杭州星河文化工作室',
      brandIndustry: '广告/公关/会展',
      salary: '2-3K',
      cityName: '杭州',
      areaDistrict: '滨江区',
      welfareList: ['五险一金', '年终奖'],
      jobDescription: '兼职，居家办公，每天写1-2篇微信公众号文章，会秀米排版，月薪2000-3000元，阅读量高还有单篇20元奖金。'
    },
    expectPass: true
  },
  {
    name: '[2000-3000兼职放行] 2000-3000元/月 兼职公众号运营 -> 应当通过',
    job: {
      jobName: '兼职公众号运营',
      brandName: '广州某新媒体工作室',
      salary: '2000-3000元/月',
      cityName: '广州',
      areaDistrict: '天河区',
      jobDescription: '远程办公，负责公众号日常推文撰写和排版。'
    },
    expectPass: true
  },
  {
    name: '[外地全职拦截] 上海8-12K五险一金公众号编辑（JD提了对接兼职写手/稿费）-> 应当直接筛掉',
    job: {
      jobName: '公众号编辑',
      salary: '8-12K',
      cityName: '上海',
      areaDistrict: '浦东新区',
      welfareList: ['五险一金', '年终奖', '带薪年假'],
      jobDescription: '负责互联网科技公众号内容运营，对接外部兼职写手并核算稿费，早九晚六，周末双休。'
    },
    expectPass: false
  },
  {
    name: '[外地全职拦截] 深圳10-15K·13薪AI公众号运营 -> 应当直接筛掉',
    job: {
      jobName: 'AI公众号运营',
      salary: '10-15K·13薪',
      cityName: '深圳',
      areaDistrict: '南山区',
      jobDescription: '负责AI大模型公众号日常撰写与排版，入职缴纳社保。'
    },
    expectPass: false
  },
  {
    name: '[外地全职拦截] 成都6-9K教育公众号编辑（标题无兼职、JD写试用期朝九晚六）-> 应当直接筛掉',
    job: {
      jobName: '公众号编辑',
      salary: '6-9K',
      cityName: '成都',
      areaDistrict: '高新区',
      jobDescription: '负责教育类公众号推文撰写与排版，试用期2个月，朝九晚六。'
    },
    expectPass: false
  }
];

for (const tc of partTimeOnlyCases) {
  const res = Filter.evaluateJob(tc.job, cfgPartTimeOnly);
  assert.strictEqual(res.pass, tc.expectPass, `[FAIL] ${tc.name}: got ${res.pass} (${res.reason})`);
  console.log(`PASS  ${tc.name} => ${res.pass ? '命中' : '跳过'} (${res.reason})`);
}

const cfg = cfgWithFullTime;

const cases = [
  {
    name: '北京海淀全职 AI 公众号编辑 -> 应当通过并标记 AI 方向',
    job: {
      jobName: 'AI公众号运营编辑',
      salary: '15-22K',
      cityName: '北京',
      areaDistrict: '海淀区',
      businessDistrict: '中关村',
      jobDescription: '负责AI科技类微信公众号日常选题、深度长文撰写、秀米排版及粉丝运营。'
    },
    expectPass: true,
    expectWorkType: 'full_time',
    expectAI: true
  },
  {
    name: '北京朝阳全职公众号编辑 -> 全职非海淀，应当拒绝',
    job: {
      jobName: '微信公众号编辑',
      salary: '12-18K',
      cityName: '北京',
      areaDistrict: '朝阳区',
      businessDistrict: '望京',
      jobDescription: '负责公司微信公众号原创文章撰写与排版，全职坐班。'
    },
    expectPass: false
  },
  {
    name: '上海全职公众号运营 -> 非北京，应当拒绝',
    job: {
      jobName: '公众号运营编辑',
      salary: '10-15K',
      cityName: '上海',
      areaDistrict: '徐汇区',
      jobDescription: '负责公众号内容更新与排版，仅限全职，不接受兼职。'
    },
    expectPass: false
  },
  {
    name: '外地兼职公众号写手（按篇计费）-> 兼职不限地区，应当通过',
    job: {
      jobName: '兼职公众号写手',
      salary: '300-500元/篇',
      cityName: '深圳',
      areaDistrict: '南山区',
      jobDescription: '远程约稿，负责科技与AI方向微信公众号深度文章撰写，无需坐班。'
    },
    expectPass: true,
    expectWorkType: 'part_time',
    expectAI: true
  },
  {
    name: '标题写上海但 JD 明确支持远程兼职的教育/职场公众号编辑 -> 应当通过',
    job: {
      jobName: '公众号编辑',
      brandName: '某在线教育科技公司',
      brandIndustry: '在线教育',
      salary: '200-300元/天',
      cityName: '上海',
      areaDistrict: '静安区',
      jobDescription: '长期招聘兼职微信公众号编辑，居家办公，负责亲子教育与家长升学类推文撰写和135编辑器排版。'
    },
    expectPass: true,
    expectWorkType: 'part_time',
    expectAI: false
  },
  {
    name: '北京海淀全职医院公众号编辑 -> 医院属于偏门行业，应当拒绝',
    job: {
      jobName: '微信公众号编辑',
      brandName: '北京海淀XX口腔医院',
      brandIndustry: '医疗健康',
      salary: '10-15K',
      cityName: '北京',
      areaDistrict: '海淀区',
      jobDescription: '负责医院微信公众号科普文章撰写与排版。'
    },
    expectPass: false
  },
  {
    name: '外地兼职医美/美容院公众号写手 -> 偏门行业，应当拒绝',
    job: {
      jobName: '兼职公众号写手',
      brandName: '某某医美整形门诊',
      brandIndustry: '医疗美容',
      salary: '200元/篇',
      cityName: '深圳',
      areaDistrict: '福田区',
      jobDescription: '远程约稿，负责医美整形项目公众号推文撰写。'
    },
    expectPass: false
  },
  {
    name: '北京海淀全职互联网公司公众号编辑 -> 互联网方向，应当通过',
    job: {
      jobName: '公众号运营编辑',
      brandName: '某互联网SaaS科技公司',
      brandIndustry: '互联网',
      salary: '15-20K',
      cityName: '北京',
      areaDistrict: '海淀区',
      businessDistrict: '上地',
      jobDescription: '负责公司互联网产品微信公众号内容选题、撰稿与排版。'
    },
    expectPass: true,
    expectWorkType: 'full_time',
    expectAI: false
  },
  {
    name: '北京海淀全职新媒体运营（实际做抖音短视频/直播/剪辑）-> 应当拒绝',
    job: {
      jobName: '新媒体运营',
      salary: '12-18K',
      cityName: '北京',
      areaDistrict: '海淀区',
      jobDescription: '负责抖音、视频号、小红书账号运营，熟练使用剪映/PR进行视频剪辑、拍摄剪辑和出镜口播，偶尔同步公众号。'
    },
    expectPass: false
  },
  {
    name: '北京海淀全职新媒体编辑（教育方向，JD明确以公众号撰稿排版为核心）-> 应当通过',
    job: {
      jobName: '新媒体编辑',
      brandName: '某K12教育科技',
      brandIndustry: '教育培训',
      salary: '14-20K',
      cityName: '北京',
      areaDistrict: '海淀区',
      businessDistrict: '五道口',
      jobDescription: '核心职责：负责教育类微信公众号日常推文选题、深度原创文章撰写、编辑校对及微信排版。'
    },
    expectPass: true,
    expectWorkType: 'full_time',
    expectAI: false
  },
  {
    name: '北京海淀小红书运营 -> 标题硬排除，应当拒绝',
    job: {
      jobName: '小红书运营',
      salary: '12-16K',
      cityName: '北京',
      areaDistrict: '海淀区',
      jobDescription: '负责小红书种草笔记撰写与达人建联。'
    },
    expectPass: false
  },
  {
    name: '北京海淀公众号实习生 -> 默认排除实习，应当拒绝',
    job: {
      jobName: '公众号编辑实习生',
      salary: '150-200元/天',
      cityName: '北京',
      areaDistrict: '海淀区',
      jobDescription: '协助微信公众号日常排版与写稿，兼职实习。'
    },
    expectPass: false
  },
  {
    name: '北京海淀只写商圈“西二旗”的全职公众号主笔 -> 商圈识别海淀，应当通过',
    job: {
      jobName: '公众号主笔',
      salary: '18-25K',
      cityName: '北京',
      areaDistrict: '',
      businessDistrict: '西二旗',
      jobDescription: '负责大模型行业观察公众号深度稿件撰写。'
    },
    expectPass: true,
    expectWorkType: 'full_time',
    expectAI: true
  },
  {
    name: '完全无关岗位（Java开发/销售）-> 列表初筛直接淘汰',
    job: {
      jobName: '大客户销售代表',
      salary: '15-25K',
      cityName: '北京',
      areaDistrict: '海淀区',
      jobDescription: '负责企业客户开拓。'
    },
    expectPass: false
  }
];

let passed = 0;
for (const tc of cases) {
  const res = Filter.evaluateJob(tc.job, cfg);
  assert.strictEqual(
    res.pass,
    tc.expectPass,
    `[FAIL] ${tc.name}\n  expected pass=${tc.expectPass}, got pass=${res.pass} (${res.reason})`
  );
  if (tc.expectWorkType) {
    assert.strictEqual(res.workType, tc.expectWorkType, `[FAIL] ${tc.name} workType mismatch`);
  }
  if (typeof tc.expectAI === 'boolean') {
    assert.strictEqual(res.isAI, tc.expectAI, `[FAIL] ${tc.name} isAI mismatch`);
  }
  passed++;
  console.log(`PASS  ${tc.name} => ${res.pass ? '命中' : '跳过'} (${res.reason})`);
}

console.log(`\n全部 ${passed}/${cases.length} 项筛选规则测试通过。`);
