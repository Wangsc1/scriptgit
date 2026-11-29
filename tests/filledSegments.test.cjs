/* Structure only: native iOS 26 Liquid Glass press-and-drag physics needs device verification. */
const assert=require('node:assert/strict')
const {load,mount,ui}=require('./remoteFiles.test.cjs')
const Control=load('components/FilledSegmentedControl.tsx',{scripting:ui}).FilledSegmentedControl
const options=[{value:0,title:'文件'},{value:1,title:'Stash'},{value:2,title:'状态'}]

let value=0;const seen=[]
for(let sel=0;sel<3;sel++){
 const h=mount(Control,{value:sel,options,onChanged:v=>{value=v;seen.push(v)}})
 const picker=h.tree
 assert.equal(picker.type,'Picker')
 assert.equal(picker.props.pickerStyle,'segmented','uses native segmented Picker for iOS 26 Liquid Glass press-and-drag')
 assert.equal(picker.props.value,sel)
 assert.equal(picker.props.listRowBackground.type,'Rectangle')
 assert.equal(picker.props.listRowBackground.props.fill,'clear')
 assert.deepEqual(picker.props.listRowInsets,{top:0,bottom:0,leading:0,trailing:0})
 assert.equal(picker.props.listRowSeparator,'hidden')
 assert.equal(picker.children.length,3)
 picker.children.forEach((opt,i)=>{
  assert.equal(opt.type,'Text')
  assert.equal(opt.props.tag,options[i].value)
  assert.deepEqual(opt.children,[options[i].title])
 })
 const before=seen.length
 picker.props.onChanged(sel)
 assert.equal(seen.length,before,'selecting active option is a no-op')
 const next=(sel+1)%3
 picker.props.onChanged(next)
 assert.equal(seen.length,before+1)
 assert.equal(value,next)
 h.unmount()
}

// String-valued options (CommitDetailPage: 更改 / 文件)
let mode='changes'
const str=mount(Control,{value:mode,options:[{value:'changes',title:'更改'},{value:'files',title:'文件'}],onChanged:v=>{mode=v}})
assert.equal(str.tree.props.pickerStyle,'segmented')
str.tree.props.onChanged('files')
assert.equal(mode,'files')
str.unmount()

// Disabled guard
let changed=0
const off=mount(Control,{value:0,options,onChanged:()=>changed++,disabled:true})
assert.equal(off.tree.props.disabled,true)
off.tree.props.onChanged(1)
assert.equal(changed,0)
off.unmount()
console.log('PASS native segmented Picker control: clear list row background, number/string tags, deduped onChanged, disabled guard')
