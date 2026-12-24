import type { Language } from '../engine'

/**
 * Lightweight Traditional Chinese (zh-TW) -> Simplified Chinese (zh-CN) translator
 * covering all UI labels, game terminology, building names, club names, and battle logs.
 */
const PHRASE_REPLACEMENTS: readonly [string, string][] = [
  ['預設', '默认'],
  ['繁體中文', '繁体中文'],
  ['簡體中文', '简体中文'],
  ['後台編輯器', '后台编辑器'],
  ['後台', '后台'],
  ['默認', '默认'],
  ['介面', '界面'],
  ['點擊', '点击'],
  ['點選', '点选'],
  ['陣亡', '阵亡'],
  ['擊殺', '击杀'],
  ['擊敗', '击败'],
  ['據點', '据点'],
  ['爭奪', '争夺'],
  ['權柄之戰', '权柄之战'],
  ['模擬器', '模拟器'],
  ['領地爭奪戰', '领地争夺战'],
  ['進攻隊列', '进攻队列'],
  ['防守隊列', '防守队列'],
  ['戰鬥隊列', '战斗队列'],
  ['發送定位', '发送定位'],
  ['佔領提供積分', '占领提供积分'],
  ['剩餘復活次數', '剩余复活次数'],
  ['連勝', '连胜'],
  ['冷卻', '冷却'],
  ['耗盡', '耗尽'],
  ['伺服器', '服务器'],
]

const TRAD_CHARS =
  '爭體簡繁語切換開遊戲後臺編輯器團戰模擬觀視導進設規參預覽圖築區鐘樓廳館靈殿鐵破陣獵影羽清活處動時間離權數計結算統計報匯導載存檔員組總級長攻守衛敵對關係結盟讓退撤線奪佔領勝敗傷耗損復狀態無護鎖隨機種子步階梯超強極速停續置篩選尋路徑平障礙樹亂間照個積累殺亡單場檢詳按鈕啟閉禁調縮放貼蓋加刪改稱介顏藍綠黃紅圈圓標顯隱座標連鄰近遠圍內外邊頭尾優先次為與及於從將把給並則若當請確認取還原出廠測報警誤錯功僅滿空剩餘低高每經過往返歸零舉說備註頁欄單總詳即實畫布拖曳移定跟自由主新局其外交策截主動求自動停前留目位示圖例析摘要載檔格式排順位職責徽章基礎力實精耐久血量倒數轉折解啟動增機率疊最高達免費限次手呆法抵孤島通完畢結束稱霸全冠亞季殿蒼穹騎士赤焰遠征軍白銀議會玄鐵衛隊拂曉先鋒霜狼聯盟金獅軍團翡翠守望烈日近衛暮光游騎怒濤艦隊磐石兄弟會星火同盟黑曜戰盟青嵐緋紅十字北境長城黃金羅盤荒原獵手黎明旅團凌風破曉霜刃赤霄玄影孤鴻烈陽滄海逐月驚雷墨羽青鋒鐵騎星河流火斷浪銀槍飛霜焚天夜梟龍吟蒼狼金甲碧落疾風碎星寒芒赤羽玄冥熾焰嵐影曜石行者戰將衛士劍豪統帥斥候破軍狂獅飛鷹遊俠長風點網計擇關閉靜達這們為與從對將讓給並則當請確認無僅滿餘數據總結統報匯導載檔案檢視詳實時間離權測試驗證誤錯敗勝戰鬥擊殺傷損復狀態護鎖隨機種類階級強極續篩尋徑障礙樹亂區團廳館靈鐘樓築鐵陣獵衛敵係奪佔領優稱簡繁體語換遊戲後臺編輯擬觀規參預覽號標記顯隱連鄰遠圍邊頭項頁欄單場條貼蓋刪顏藍綠黃紅圓調縮鈕廠備註說舉斷異際駐軍衝突襲防禦勢力雙專屬職責順積累獎勵郵發歸補資料來經應該會裡裏長門問題環節傳遞畢終歷史錄協助議書寫讀製準確變動轉折疊響處壓廣廢棄獨立現場顯示鍵盤滑鼠滾輪鏡頭跟隨鎖定快轉瞬間完成處於佔據點數額外機率觸發免費無限消耗量均平存活時長易手次評估依據候選誤差範圍距離權重推演日誌筆刷塗抹儲存島嶼孤獨網絡擴張展開收合排序降升搜尋濾清空全部別稱呼頁簽標題說明幫截斷路線欲佔領發出通知讓位撤離營陣營策略駐紮守須執該沒億萬鳳雲電飛華國聖醫藥斬絕滅毀夢輝陽陰鳴嘯淵槍翼虎鶴鯤鵬賢傑俊關閣宮幫巔榮譽勳紀創啟曙傲殘銳迅震誅戮懲罰審判愛學寶貝歡樂夢境歲月風雪電閃雷鳴東華龍鳳飛躍雲端萬歲億萬'

const SIMP_CHARS =
  '争体简繁语切换开游戏后台编辑器团战模拟观视导进设规参预览图筑区钟楼厅馆灵殿铁破阵猎影羽清活处动时间离权数计结算统计报汇导载存档员组总级长攻守卫敌对关系结盟让退撤线夺占领胜败伤耗损复状态无护锁随机种子步阶梯超强极速停续置筛选寻路径平障碍树乱间照个积累杀亡单场检详按钮启闭禁调缩放贴盖加删改称介颜蓝绿黄红圈圆标显隐座标连邻近远围内外边头尾优先次为与及于从将把给并则若当请确认取还原出厂测报警误错功仅满空剩余低高每经过往返归零举说备注页栏单总详即实画布拖曳移定跟自由主新局其外交策截主动求自动停前留目位示图例析摘要载档格式排顺位职责徽章基础力实精耐久血量倒数转折解启动增机率叠最高达免费限次手呆法抵孤岛通完毕结束称霸全冠亚季殿苍穹骑士赤焰远征军白银议会玄铁卫队拂晓先锋霜狼联盟金狮军团翡翠守望烈日近卫暮光游骑怒涛舰队磐石兄弟会星火同盟黑曜战盟青岚绯红十字北境长城黄金罗盘荒原猎手黎明旅团凌风破晓霜刃赤霄玄影孤鸿烈阳沧海逐月惊雷墨羽青锋铁骑星河流火断浪银枪飞霜焚天夜枭龙吟苍狼金甲碧落疾风碎星寒芒赤羽玄冥炽焰岚影曜石行者战将卫士剑豪统帅斥候破军狂狮飞鹰游侠长风点网计择关闭静达这们为与从对将让给并则当请确认无仅满余数据总结统报汇导载档案检视详实时间离权测试验证误错败胜战斗击杀伤损复状态护锁随机种类阶级强极续筛寻径障碍树乱区团厅馆灵钟楼筑铁阵猎卫敌系夺占领优称简繁体语换游戏后台编辑拟观规参预览号标记显隐连邻远围边头项页栏单场条贴盖删颜蓝绿黄红圆调缩钮厂备注说举断异际驻军冲突袭防御势力双专属职责顺积累奖励邮发归补资料来经应该会里里长门问题环节传递毕终历史录协助议书写读制准确变动转折叠响处压广废弃独立现场显示键盘滑鼠滚轮镜头跟随锁定快转瞬间完成处于占据点数额外机率触发免费无限消耗量均平存活时长易手次评估依据候选误差范围距离权重推演日志笔刷涂抹储存岛屿孤独网络扩张展开收合排序降升搜寻滤清空全部别称呼页签标题说明帮截断路线欲占领发出通知让位撤离营阵营策略驻扎守须执该没亿万凤云电飞华国圣医药斩绝灭毁梦辉阳阴鸣啸渊枪翼虎鹤鲲鹏贤杰俊关阁宫帮巅荣誉勋纪创启曙傲残锐迅震诛戮惩罚审判爱学宝贝欢乐梦境岁月风雪电闪雷鸣东华龙凤飞跃云端万岁亿万'

const TRAD_TO_SIMP = new Map<string, string>()
const SIMP_TO_TRAD = new Map<string, string>()
const TRAD_ONLY_SET = new Set<string>()

for (let i = 0; i < Math.min(TRAD_CHARS.length, SIMP_CHARS.length); i++) {
  const tc = TRAD_CHARS[i]
  const sc = SIMP_CHARS[i]
  if (tc !== sc) {
    TRAD_ONLY_SET.add(tc)
    if (!TRAD_TO_SIMP.has(tc)) {
      TRAD_TO_SIMP.set(tc, sc)
    }
  }
}

for (let i = 0; i < Math.min(TRAD_CHARS.length, SIMP_CHARS.length); i++) {
  const tc = TRAD_CHARS[i]
  const sc = SIMP_CHARS[i]
  // Only map genuinely simplified characters (never overwrite a valid Traditional character)
  if (tc !== sc && !TRAD_ONLY_SET.has(sc) && !SIMP_TO_TRAD.has(sc)) {
    SIMP_TO_TRAD.set(sc, tc)
  }
}

/**
 * Bidirectionally converts Traditional Chinese (zh-TW) <-> Simplified Chinese (zh-CN)
 * so both built-in UI text and imported CSV club/member names adapt to the user's language setting.
 */
export function localizeText(text: string, lang: Language): string {
  if (!text) return text
  if (lang === 'zh-CN') {
    let out = text
    for (const [from, to] of PHRASE_REPLACEMENTS) {
      if (out.includes(from)) {
        out = out.split(from).join(to)
      }
    }
    let result = ''
    for (let i = 0; i < out.length; i++) {
      const ch = out[i]
      result += TRAD_TO_SIMP.get(ch) ?? ch
    }
    return result
  }

  // lang === 'zh-TW': convert any Simplified Chinese characters (e.g. from imported CSV) to Traditional
  let out = text
  for (const [trad, simp] of PHRASE_REPLACEMENTS) {
    if (simp !== trad && out.includes(simp)) {
      out = out.split(simp).join(trad)
    }
  }
  let result = ''
  for (let i = 0; i < out.length; i++) {
    const ch = out[i]
    result += SIMP_TO_TRAD.get(ch) ?? ch
  }
  return result
}
