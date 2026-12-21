import {writeFileSync,readFileSync} from 'node:fs';
import {chainAtlas} from '../web/src/lib/chain-atlas.js';
import {builtins,findMap,knownMember,norm} from '../src/library/presentation.js';
import coverage from '../src/library/sector-terms.json' with {type:'json'};
const sector:Record<string,string>={};
for(const [t,terms] of Object.entries(coverage))for(const term of terms)sector[norm(term)]=t;
const source=[
 '原油 乙烯 纯苯 塑料加工 纯苯 有机中间体 涂料 有机硅 萤石 聚氨酯 表面活性剂 塑料加工 橡胶制品 润滑油',
 '天然气 甲醇 天然气 天然气 天然气 天然气',
 '煤炭 煤炭 煤炭 煤炭 煤炭',
 '金属冶炼 矿石 硫酸 磷酸 钙镁材料 矿石',
 '空气 合成氨 半导体制造',
 '氢气 水处理剂 水 水',
 '油脂化工 生物质 生物质 日化与个护',
 '氯碱联产 卤水资源 锂盐 卤水资源'
];
const sectors=[
 '矿物加工 油田化学品 矿物加工 矿物加工 矿物加工 油田化学品 矿物加工',
 '食品与发酵 食品与发酵 食品与发酵 生物质 纺织染整 纺织染整 聚氨酯 胶黏剂 涂料 造纸化学品 涂料 塑料加工 原油 制造业 药用原辅料 纺织染整 橡胶制品 建筑材料 金属冶炼 金属冶炼 金属表面处理 装备与交通 装备与交通 装备与交通 装备与交通 装备与交通 半导体制造 半导体制造 制造业 资源回收 金属切削液',
 '能源与公用工程 天然气 水处理剂',
 '建筑材料 建筑材料 建筑材料 建筑材料',
 '水处理剂'
];
const industries=['矿物加工','制造业','能源与公用工程','建筑材料','水处理剂'];
const chem:Record<number,string>={};
for(const [a,b,t] of [
 [0,0,'硫酸'],[1,1,'氯碱联产'],[2,2,'合成氨'],[3,3,'磷酸'],[4,4,'萤石'],[5,5,'硫酸'],[6,6,'烧碱'],[7,7,'纯碱'],[8,8,'硫磺'],[9,14,'金属冶炼'],[15,15,'磷酸'],[16,16,'乙烯'],[17,17,'纯苯'],[18,20,'有机中间体'],[21,21,'环氧乙烷'],[22,22,'制造业'],[23,23,'合成氨'],[24,34,'化肥'],[35,39,'农业制剂'],[40,50,'涂料'],[51,51,'橡胶制品'],[52,52,'涂料'],[53,56,'纺织染整'],[57,57,'胶黏剂'],[58,58,'聚乙烯'],[59,59,'聚丙烯'],[60,60,'聚氯乙烯'],[61,61,'苯乙烯'],[62,63,'纯苯'],[64,64,'聚酯'],[65,67,'塑料加工'],[68,72,'橡胶制品'],[73,73,'有机硅'],[74,74,'纯苯'],[75,75,'对二甲苯'],[76,76,'丙烯'],[77,79,'有机中间体'],[80,80,'表面活性剂'],[81,81,'水处理剂'],[82,82,'矿物加工'],[83,83,'橡胶制品'],[84,84,'塑料加工'],[85,85,'水处理剂'],[86,86,'半导体制造'],[87,87,'油田化学品'],[88,88,'聚氨酯'],[89,89,'造纸化学品'],[90,90,'纺织染整'],[91,91,'生物质'],[92,95,'半导体制造'],[96,98,'水处理剂'],[99,99,'胶黏剂'],[100,103,'制造业'],[104,106,'表面活性剂'],[107,115,'日化与个护'],[116,116,'塑料加工'],[117,117,'表面活性剂'],[118,123,'制造业'],[124,127,'有机中间体'],[128,128,'农业制剂'],[129,129,'涂料'],[130,130,'日化与个护'],[131,133,'制造业'],[134,134,'化肥'],[135,135,'日化与个护']
] as const)for(let i:number=a;i<=b;i++)chem[i]=t;
const records:string[][]=[];
for(const [track,tree] of Object.entries(chainAtlas))for(const n of tree.entries){
 const origin=track==='source',[i,j,k]=n.id.split('.').map(Number);
 let base=Number.isInteger(j)?(origin?source:sectors)[i].split(' ')[j]:origin?findMap(n.label)?.topic:industries[i];
 if(!origin&&i===1&&j===13&&k!==undefined)base=chem[k];
 if(!origin&&i===1&&j===25&&k!==undefined&&[6,7,8,9,10,20,21].includes(k))base='锂离子电池';
 if(!origin&&i===1&&j===16&&n.parents.concat(n).some(p=>p.label.includes('塑料')))base='塑料加工';
 const term=n.chemical?.name||n.label;
 if(!base||!builtins.some(d=>d.topic===base))throw Error(track+':'+n.id+' '+base);
 const own=findMap(term)?.topic;
 const belongs=sector[norm(term)];
 const match=knownMember(term);
 const primary=own||match.find(x=>x.sheet.topic===belongs||x.sheet.topic===base)?.sheet.topic||belongs||match[0]?.sheet.topic||base;
 records.push([(origin?'s':'a')+n.id,n.label,term===n.label?'':term,n.relation||'',base,primary]);
}
writeFileSync('src/library/directory.json',JSON.stringify(records)+'\n');
console.log(records.length,'entries')
