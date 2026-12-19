// Isolated presentation data. Never sent to an API or mixed with incident records.
export const demoZones = [
 ['RAW_MATERIAL_PREPARATION','Raw Material Preparation','원재료 준비'], ['WASHING_CUTTING','Washing & Cutting','세척 및 절단'], ['SEASONING_MIXING','Seasoning & Mixing','양념 및 혼합'], ['PACKAGING','Packaging','포장'], ['COLD_STORAGE','Cold Storage','냉장 보관'], ['QUALITY_CONTROL','Quality Control','품질 관리'],
] as const;
export const demoCameras = demoZones.flatMap(([code,name],zone)=>Array.from({length:4},(_,index)=>({id:`demo-camera-${zone}-${index}`,name:`CAM-${String(zone+1).padStart(2,'0')}-${String(index+1).padStart(2,'0')}`,connectivityStatus:zone===3&&index===2?'DISCONNECTED':zone===4&&index===3?'CONNECTING':'CONNECTED',lastSeenAt:new Date(Date.now()-(zone===3&&index===2?65:zone===4&&index===3?8:zone+index+1)*60000).toISOString(),room:{code,name}})));
export const demoTrend=[91.2,92.8,93.4,92.1,94.5,95.1,94.2];
export const demoActivity=[5,4,6,3,4,2,3];
export const demoBreakdown=[{name:'Mask',value:15,color:'#3b82f6'},{name:'Hairnet',value:12,color:'#38bdf8'}];
export const demoIncidents=Array.from({length:8},(_,i)=>({id:`DEMO-${String(1038-i).padStart(4,'0')}`,status:i<2?'OPEN':i===5?'LOST_TRACKING':'RESOLVED',createdAt:new Date(Date.now()-(i*112+18)*60000).toISOString(),originatingDetection:{camera:demoCameras[[0,6,13,20,8,17,4,22][i]],ppeType:{code:i%3===0?'HAIRNET':'MASK'}}}));
