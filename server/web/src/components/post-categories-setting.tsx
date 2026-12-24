import { SettingsListHeader } from './settings-list-header';
import { categoryAccent } from './mobile-category-filter';
import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Tags, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useSettingsField, type SettingsMemory } from '@/lib/settings-memory';
import { maxPostCategories, postCategoryLabel } from '../../../shared/post-categories';

type CategoryRename = {from:string;to:string};
export type CategoriesChange = (labels:string[],renames:CategoryRename[],orderOnly?:boolean)=>void;

export function PostCategoriesSetting({memory, labels, onChange, onReload, initializing=false, onSaving}: {
  memory?: SettingsMemory;
  initializing?:boolean;
  onSaving?:(busy:boolean)=>void;
  labels:string[]|null;
  onChange:CategoriesChange;
  onReload:()=>void;
}) {
  const [expanded, setExpanded] = useSettingsField(memory, 'categoryExpanded', initializing);
  const [editor,setEditor]=useState<{from?:string;value:string} | null>(null);
  const [rename, setRename] = useState<CategoryRename | null>(null);
  const [orderDraft, setOrderDraft] = useState<{base:string[]; next:string[]} | null>(null);
  const [retryDeletion, setRetryDeletion] = useState('');
  const [deletion, setDeletion] = useState<string | null>(null);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const lock=useRef(false);
  const order = orderDraft && JSON.stringify(labels) === JSON.stringify(orderDraft.base) ? orderDraft.next : null;
  const rows = order ?? labels;
  useEffect(() => {
    if (orderDraft && !order) {
      setOrderDraft(null);
      setError(JSON.stringify(labels) === JSON.stringify(orderDraft.next) ? '' : '分类已变化，请重新排序');
    }
  }, [labels, orderDraft, order]);

  async function save(next:string[], {renames = [], orderOnly = false}: {
    renames?:CategoryRename[]; orderOnly?:boolean;
  } = {}) {
    if(!labels||lock.current)return;
    lock.current=true;
    setSaving(true); onSaving?.(true);
    setError('');
    setRetryDeletion('');
    try {
      const response=await fetch('/api/categories',{
        method:'PUT',cache:'no-store',headers:{'content-type':'application/json'},
        body:JSON.stringify({labels:next,renames,baseLabels:labels}),
        signal:AbortSignal.timeout(30000),
      });
      const data=await response.json() as {categories?:string[];error?:string};
      if(!response.ok||!Array.isArray(data.categories)){
        setError(data.error || `分类保存失败（${response.status}）`);
        if (response.status === 409) {
          setRename(null);
          setDeletion(null);
          setRetryDeletion(deletion ?? '');
          setOrderDraft(null);
          onReload();
        } else if (orderOnly) setOrderDraft({base:labels,next});
        return;
      }
      setRename(null);
      setDeletion(null);
      setOrderDraft(null);
      onChange(data.categories,renames,orderOnly);
      if (!orderOnly) {
        setEditor(null);
        setExpanded(true);
      }
    } catch (failure) {
      setError(failure instanceof Error && failure.name === 'TimeoutError'
        ? '请求超时，保存结果暂未确认' : '请求中断或响应无效，保存结果暂未确认');
      if (orderOnly) setOrderDraft({base:labels,next});
      if (deletion) {
        setDeletion(null);
        setRetryDeletion(deletion);
      }
      setRename(null);
      onReload();
    } finally {
      lock.current=false;
      setSaving(false); onSaving?.(false);
    }
  }

  function confirmDeletion(label:string) {
    if (!labels || labels.length <= 1 || !labels.includes(label) || lock.current) return;
    setError('');
    setRetryDeletion('');
    setDeletion(label);
  }

  function move(index:number, direction:-1|1) {
    const target=index+direction;
    if(!labels||target<0||target>=labels.length)return;
    const next=[...labels];
    [next[index],next[target]]=[next[target],next[index]];
    void save(next,{orderOnly:true});
  }

  function submit(){
    if(!labels||!editor||rename||lock.current)return;
    const label=postCategoryLabel(editor.value);
    if(!label){
      setError('请输入 1–24 个字符，且不能叫「全部」或「待分类」');
      return;
    }
    if(label===editor.from){setEditor(null);setError('');return;}
    if(labels.includes(label)){setError('这个分类已经存在');return;}
    if(editor.from){
      if (!labels.includes(editor.from)) { setError('原分类已变化，请取消后重新选择'); return; }
      setError('');
      setRename({from:editor.from,to:label});
    }else{
      void save([...labels,label]);
    }
  }

  function closeEditor() {
    if (lock.current) return;
    setRename(null);
    setEditor(null);
    setError('');
  }

  return <section aria-label="分类管理">
    <SettingsListHeader icon={Tags} title="分类管理" action="添加分类"
      disabled={!labels || saving || !!order || labels.length >= maxPostCategories}
      onAdd={() => { setError(''); setEditor({value:''}); }} />
    <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border text-sm">
      <button type="button" className="flex w-full items-center gap-2 px-4 py-3 text-left" aria-expanded={expanded}
        aria-controls="post-category-rows" onClick={() => setExpanded(!expanded)}>
        <b className="flex-1 font-medium">帖子分类</b>
        <span className="text-muted-foreground">{labels ? labels.length + ' 个分类' : '—'}</span>
        {expanded ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4 text-muted-foreground" />}
      </button>
      <div id="post-category-rows" hidden={!expanded}>
        {expanded && <>
          {rows===null?<button type="button" className="w-full p-4 text-sm text-muted-foreground" onClick={onReload}>重新读取分类</button>:
            rows.map((label,index)=><div key={label} className="flex min-w-0 items-center border-b border-border pl-4 pr-2 py-2.5 last:border-b-0 sm:gap-1 sm:px-4">
              <span className="mr-3 size-3 shrink-0 rounded-full" style={{background:categoryAccent(label)}}/><span className="min-w-0 flex-1 break-all text-sm font-medium">{label}</span>
              <Button type="button" variant="ghost" size="icon-lg" disabled={saving||!!order||index===0} aria-label={`上移分类 ${label}`} title="上移" onClick={()=>move(index,-1)}><ArrowUp className="text-muted-foreground"/></Button>
              <Button type="button" variant="ghost" size="icon-lg" disabled={saving||!!order||index===rows.length-1} aria-label={`下移分类 ${label}`} title="下移" onClick={()=>move(index,1)}><ArrowDown className="text-muted-foreground"/></Button>
              <Button type="button" variant="ghost" disabled={saving||!!order} aria-label={`改名 ${label}`} onClick={()=>{setError('');setEditor({from:label,value:label});}} className="text-primary">改名</Button>
              <Button type="button" variant="ghost" size="icon-lg" disabled={saving||!!order||rows.length<=1} aria-label={`删除分类 ${label}`} onClick={()=>confirmDeletion(label)}><Trash2 className="text-muted-foreground"/></Button>
            </div>)}
          <p className="px-4 py-3 text-xs leading-5 text-muted-foreground">
            上下移动后自动保存，时间线和收藏会按此顺序显示。删除分类后，关联订阅将改为未分类，历史帖子保持不变。
          </p>
        </>}
      </div>
    </div>
    {!editor && !deletion && error && <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-destructive">
      {order && '排序未保存，'}{error}
      {order && <>
        <Button size="sm" variant="outline" onClick={() => void save(order,{orderOnly:true})}>重试</Button>
        <Button size="sm" variant="ghost" onClick={() => { setOrderDraft(null); setError(''); }}>放弃</Button>
      </>}
      {retryDeletion && labels && labels.length > 1 && labels.includes(retryDeletion) &&
        <Button size="sm" variant="outline" onClick={() => confirmDeletion(retryDeletion)}>重新确认删除</Button>}
    </div>}
    <AlertDialog open={!!deletion} onOpenChange={open => {
      if (open || lock.current) return;
      setDeletion(null);
      setError('');
    }}>
      {deletion && <AlertDialogContent className="settings-ui w-[calc(100%-2rem)]">
        <AlertDialogHeader className="min-w-0 break-all">
          <AlertDialogTitle>删除分类「{deletion}」？</AlertDialogTitle>
          <AlertDialogDescription>关联订阅将改为未分类，历史帖子保持不变。</AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={saving}>取消</AlertDialogCancel>
          <AlertDialogAction variant="destructive"
            disabled={saving || !labels || labels.length <= 1 || !labels.includes(deletion)}
            onClick={() => {
              if (labels && labels.length > 1 && labels.includes(deletion)) {
                void save(labels.filter(label => label !== deletion));
              }
            }}>
            {saving ? '删除中…' : error ? '重试删除' : '确认删除'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>}
    </AlertDialog>
    <Dialog open={!!editor} onOpenChange={open => { if (!open) closeEditor(); }}>
      {editor && <DialogContent className="settings-ui sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{editor.from ? '分类改名' : '添加分类'}</DialogTitle>
          <DialogDescription>{editor.from ? '改名会同步更新历史帖子和来源。' : '输入 1–24 个字符的分类名称。'}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={event => {event.preventDefault();submit();}}>
          <Input autoFocus className="h-10 rounded-xl" aria-label={editor.from ? '编辑分类 '+editor.from : '新分类名称'}
            value={editor.value} placeholder="输入分类名称" onChange={event=>{setError('');setEditor({...editor,value:event.target.value});}} disabled={saving}/>
          {!rename && error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={saving} onClick={closeEditor}>取消</Button>
            <Button type="submit" disabled={!labels || saving || (!editor.from && labels.length >= maxPostCategories)}>
              {saving ? '保存中…' : editor.from ? (error ? '重试改名' : '保存改名') : error ? '重试添加' : '添加'}
            </Button>
          </DialogFooter>
        </form>
        <AlertDialog open={!!rename} onOpenChange={open => {
          if (!open && !lock.current) { setRename(null); setError(''); }
        }}>
          {rename && <AlertDialogContent className="settings-ui w-[calc(100%-2rem)]">
            <AlertDialogHeader className="min-w-0 break-all">
              <AlertDialogTitle>确认修改分类名称？</AlertDialogTitle>
              <AlertDialogDescription>将「{rename.from}」改为「{rename.to}」，同时更新使用此分类的历史帖子和来源默认分类。</AlertDialogDescription>
            </AlertDialogHeader>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={saving}>取消</AlertDialogCancel>
              <AlertDialogAction disabled={saving || !labels} onClick={() => {
                if (labels) void save(labels.map(item => item === rename.from ? rename.to : item), {renames:[rename]});
              }}>{saving ? '保存中…' : error ? '重试改名' : '确认改名'}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>}
        </AlertDialog>
      </DialogContent>}
    </Dialog>
  </section>;
}
