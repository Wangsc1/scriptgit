/* Structure only: native Liquid Glass appearance needs device verification. */
const assert=require('node:assert/strict')
const {load,mount,ui}=require('./remoteFiles.test.cjs')
const Control=load('components/FilledSegmentedControl.tsx',{scripting:ui,'../constants/colors':{COLOR_ACCENT:'systemBlue'}}).FilledSegmentedControl
const options=[{value:0,title:'文件'},{value:1,title:'Stash'},{value:2,title:'状态'}]

// 1. iOS 26+: Liquid Glass capsule surface
global.Device={systemVersion:'26.0'}
global.UIGlass={regular:()=>({interactive:v=>({kind:'regular',interactive:v})})}
let value=0;const seen=[]
for(let sel=0;sel<3;sel++){
 const h=mount(Control,{value:sel,options,onChanged:v=>{value=v;seen.push(v)}})
 const outer=h.tree;assert.equal(outer.type,'HStack')
 assert.deepEqual(outer.props.glassEffect,{glass:{kind:'regular',interactive:true},shape:'capsule'},'iOS 26+ uses regular interactive Liquid Glass capsule')
 assert.equal(outer.props.listRowBackground.type,'Rectangle');assert.equal(outer.props.listRowBackground.props.fill,'clear')
 assert.deepEqual(outer.props.listRowInsets,{top:0,bottom:0,leading:0,trailing:0})
 assert.equal(outer.props.listRowSeparator,'hidden')
 const row=outer.children[0];assert.equal(row.type,'HStack');assert.equal(row.props.padding,5);assert.equal(row.children.length,3)
 row.children.forEach((b,i)=>{
  const text=b.children[0]
  assert.equal(b.type,'Button');assert.deepEqual(b.props.frame,{maxWidth:'infinity'});assert.equal(text.type,'Text');assert.deepEqual(text.children,[options[i].title])
  assert.equal(text.props.frame.maxWidth,'infinity');assert.equal(text.props.frame.alignment,'center');assert.equal(text.props.frame.minHeight,38)
  if(i===sel){assert.equal(text.props.background.type,'Capsule');assert.equal(text.props.foregroundStyle,'systemBlue')}
  else{assert.equal(text.props.background,undefined);assert.equal(text.props.foregroundStyle,'label')}
  const before=seen.length;b.props.action();assert.equal(seen.length,before+(i===sel?0:1))
 })
 h.unmount()
}

// 2. iOS < 26: graceful ultraThinMaterial capsule fallback
global.Device={systemVersion:'18.4'}
const legacy=mount(Control,{value:0,options,onChanged:()=>{}})
assert.equal(legacy.tree.props.glassEffect,undefined)
assert.deepEqual(legacy.tree.props.background,{style:'ultraThinMaterial',shape:'capsule'})
assert.equal(legacy.tree.props.clipShape,'capsule')
legacy.unmount()
delete global.Device;delete global.UIGlass

// 3. Disabled guard
let changed=0;const off=mount(Control,{value:0,options,onChanged:()=>changed++,disabled:true})
off.tree.children[0].children.forEach(b=>{assert.equal(b.props.disabled,true);b.props.action()});assert.equal(changed,0)
off.unmount()
console.log('PASS Liquid Glass segmented control: iOS 26+ regular interactive glass capsule, clear list row background, Capsule selected pill, iOS < 26 material fallback, disabled guard')
