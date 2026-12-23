import {it,expect} from 'vitest';
import {facing,nextSpot,placeTag} from '../web/src/components/universe/orbital-tour.js';

it('uses the current camera and rejects the rear hemisphere and silhouette',()=>{
 const v=(x:number,z:number)=>({x,y:0,z});
 expect(facing(v(0,1),v(0,10))).toBeCloseTo(1);
 expect(facing(v(0,1),v(0,-10))).toBeLessThan(0);
 expect(facing(v(0,1),v(10,0))).toBeLessThan(0);
 const node={id:'a',x:0,y:.08,front:.75,links:3};
 const choices=[node,{...node,id:'b',x:.16},{...node,id:'back',front:-1}];
 expect(nextSpot(choices,0,[])).toBe('a');
 expect(nextSpot(choices,1,['a'])).toBe('b');
 expect(nextSpot(choices.slice(-1),0,[])).toBeNull();
});
it('avoids stacking labels and drops those without room',()=>{
 const area={left:0,top:0,width:250,height:160};
 const a=placeTag(125,80,140,32,area,[],true)!;
 const b=placeTag(125,80,140,32,area,[a],false)!;
 expect(a.top+a.height).toBeLessThan(b.top);
 expect(placeTag(125,80,120,28,area,[area],false)).toBeUndefined();
});
