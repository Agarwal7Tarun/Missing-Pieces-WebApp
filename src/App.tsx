import { useEffect, useState } from 'react'
import { io } from 'socket.io-client'
import {
  Archive, ArrowRightLeft, Bell, BriefcaseBusiness, Check, CheckCircle2, ChevronRight,
  Clock3, Coins, Database, Eye, FileText, Gavel, LayoutDashboard, LockKeyhole, Pause,
  Play, RotateCcw, Send, ShieldCheck, Square, Trophy, Users, X
} from 'lucide-react'
import './App.css'
import './poster-theme.css'

type Role = 'admin' | 'organizer' | 'judge' | 'team'
type Team = { code:string; name:string; department:string; credits:number }
type VaultItem = { id:number; title:string; cost:number; reliability:string; department:string }
type SubmissionDraft = { decision:string; evidence:string; risks:string; saved_at:string }
type State = {
  event:{name:string;status:string;elapsed:number;duration:number;mission_update:string;mission_update_id:number;credit_transfer_enabled:number;vault_unlocked:number}
  settings:{case_title:string;case_study:string;question:string}
  teams:Team[]; users:{id:number;username:string;role:Role;team_code:string|null;display_name:string|null;active:number;locked:number;lock_reason:string|null;lock_count:number;locked_at:string|null}[];
  vault:VaultItem[]; invites:any[]; messages:any[]; transactions:any[]
  submissions:{id:number;team_code:string;decision:string;evidence:string;risks:string;submitted_at:string}[]; purchases:any[]
  teamMembers:{team_code:string;member_name:string;member_order:number}[];
  teamQuestions:{team_code:string;question:string}[];
  judgingCriteria:{id:number;title:string;description:string;display_order:number;active:number}[];
  teamScores:{team_code:string;criterion_id:number;score:number;judged_by:string;updated_at:string}[];
}
type PostResult = State & {issuedCredential?:{username:string;password:string}}
type Post = (path:string,body?:any)=>Promise<PostResult>

const API = (import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:3001' : '')).replace(/\/+$/,'')
const socket = io(API || undefined)

function formatTime(seconds:number) {
  const m = Math.floor(seconds/60)
  const s = seconds % 60
  return `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`
}

async function getTeamCaseExtension(teamCode:string,sessionToken:string) {
  const response = await fetch(`${API}/api/team-case-extensions/${encodeURIComponent(teamCode)}`,{
    headers:{Authorization:`Bearer ${sessionToken}`}
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Could not load this team case extension')
  return String(data.caseExtension || '')
}

async function getTeamVaultDetails(teamCode:string,sessionToken:string) {
  const response = await fetch(`${API}/api/team-vault/${encodeURIComponent(teamCode)}`,{
    headers:{Authorization:`Bearer ${sessionToken}`}
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Could not load purchased Data Vault details')
  return data as {id:number;detail:string}[]
}

async function getTeamSubmissionDraft(sessionToken:string) {
  const response = await fetch(`${API}/api/submission-draft`,{
    headers:{Authorization:`Bearer ${sessionToken}`}
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Could not load the saved draft')
  return data.draft as SubmissionDraft | null
}

function App() {
  const [session,setSession] = useState<{role:Role;username:string;teamCode?:string;sessionToken:string}|null>(null)
  const [state,setState] = useState<State|null>(null)
  const [loginRole,setLoginRole] = useState<Role>('team')
  const [username,setUsername] = useState('')
  const [password,setPassword] = useState('')
  const [loginError,setLoginError] = useState('')
  const [showUpdate,setShowUpdate] = useState(false)

  useEffect(() => {
    const headers:Record<string,string> = {}
    if (session?.sessionToken) headers.Authorization = `Bearer ${session.sessionToken}`
    fetch(`${API}/api/state`,{headers})
      .then(async response=>{
        const data=await response.json()
        if(!response.ok) throw new Error(data.error || 'Could not load event state')
        setState(data as State)
      })
      .catch(error=>console.error('Could not load event state',error))
  },[session?.sessionToken])

  useEffect(() => {
    const receiveState = (nextState:State) => {
      if (session && !Array.isArray(nextState.teams)) return
      setState(nextState)
    }
    socket.on('state',receiveState)
    return () => { socket.off('state',receiveState) }
  },[session?.sessionToken])

  useEffect(() => {
    if (!session) return
    const registerSession = () => {
      socket.emit('register-session',session.sessionToken)
      if (session.role==='team') socket.emit('subscribe-team-extension',session.sessionToken)
    }
    const accountDisabled = () => {
      setLoginError('This account has been deactivated.')
      setSession(null)
    }
    const sessionExpired = () => {
      setLoginError('Your session expired. Please sign in again.')
      setSession(null)
    }
    const accountLocked = (payload:{reason:string}) => {
      setLoginError(`This Team profile is locked: ${payload.reason}`)
      setSession(null)
    }
    if (socket.connected) registerSession()
    socket.on('connect',registerSession)
    socket.on('accountDisabled',accountDisabled)
    socket.on('sessionExpired',sessionExpired)
    socket.on('accountLocked',accountLocked)
    return () => {
      socket.off('connect',registerSession)
      socket.off('accountDisabled',accountDisabled)
      socket.off('sessionExpired',sessionExpired)
      socket.off('accountLocked',accountLocked)
      if (session.role==='team'&&socket.connected) socket.emit('unsubscribe-team-extension',session.sessionToken)
    }
  },[session?.role,session?.sessionToken])

  useEffect(() => {
    if (!session || session.role !== 'team') return
    let locked = false
    let reportTimer:number|undefined
    const monitoringStartedAt = Date.now()
    const canReportViolation = () => Date.now() - monitoringStartedAt >= 3000

    const reportViolation = (type:'tab_hidden'|'window_blur'|'fullscreen_exit') => {
      if (locked) return
      locked = true
      if (reportTimer) window.clearTimeout(reportTimer)
      reportTimer = window.setTimeout(() => {
        fetch(`${API}/api/team-security/violation`,{
          method:'POST',
          headers:{'Content-Type':'application/json',Authorization:`Bearer ${session.sessionToken}`},
          body:JSON.stringify({type})
        }).catch(error=>console.error('Could not report Team security violation',error))
      },150)
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && canReportViolation()) reportViolation('tab_hidden')
    }
    const onBlur = () => {
      if (canReportViolation()) reportViolation('window_blur')
    }
    document.addEventListener('visibilitychange',onVisibilityChange)
    window.addEventListener('blur',onBlur)
    return () => {
      document.removeEventListener('visibilitychange',onVisibilityChange)
      window.removeEventListener('blur',onBlur)
      if (reportTimer) window.clearTimeout(reportTimer)
    }
  },[session?.role,session?.sessionToken])

  useEffect(() => {
    if (!state || !state.event.mission_update_id) return
    const key = `mission-seen-${state.event.mission_update_id}`
    if (!sessionStorage.getItem(key)) {
      setShowUpdate(true)
      sessionStorage.setItem(key,'true')
    }
  },[state?.event.mission_update_id])

  const eventRunning=Boolean(state?.event.status==='running'&&state.event.elapsed<state.event.duration)

  const post = async (path:string, body:any={}):Promise<PostResult> => {
    const headers:Record<string,string> = {'Content-Type':'application/json'}
    if (session?.sessionToken) headers.Authorization = `Bearer ${session.sessionToken}`
    const r = await fetch(`${API}${path}`,{method:'POST',headers,body:JSON.stringify(body)})
    const data = await r.json()
    if (!r.ok) throw new Error(data.error || 'Request failed')
    setState(data as State)
    return data as PostResult
  }

  const login = async (e:React.FormEvent) => {
    e.preventDefault()
    if (loginRole==='team' && !eventRunning) {
      setLoginError('Team accounts can sign in only while the event timer is running.')
      return
    }
    const r = await fetch(`${API}/api/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password,role:loginRole})})
    const data = await r.json()
    if (!r.ok) { setLoginError(data.error); return }
    setState(null)
    setSession(data)
  }

  const selectRole = (role:Role) => {
    setLoginRole(role)
    setUsername('')
    setPassword('')
    setLoginError('')
  }

  if (!session) return <Login loginRole={loginRole} selectRole={selectRole} username={username} password={password}
    setUsername={setUsername} setPassword={setPassword} login={login} error={loginError} eventRunning={eventRunning} />
  if (!state || !Array.isArray(state.teams)) return <div className="loading"><div className="piece-loader">◆</div><p>Connecting to the control room…</p></div>

  const logout = () => {
    const token=session.sessionToken
    fetch(`${API}/api/logout`,{method:'POST',headers:{Authorization:`Bearer ${token}`}})
      .then(response=>{if(!response.ok) throw new Error('Could not revoke the current session')})
      .catch(error=>console.error('Could not revoke the current session',error))
    setSession(null)
  }

  return <div className="app-shell">
    {showUpdate && <MissionUpdate text={state.event.mission_update} close={()=>setShowUpdate(false)} />}
    <Sidebar role={session.role} username={session.username} teamCode={session.teamCode} logout={logout} />
    <main className="main-area">
      <Topbar state={state} role={session.role} />
      {session.role === 'team' && <TeamDashboard state={state} teamCode={session.teamCode!} sessionToken={session.sessionToken} post={post} />}
      {session.role === 'organizer' && <OrganizerDashboard state={state} post={post} sessionToken={session.sessionToken} />}
      {session.role === 'admin' && <AdminDashboard state={state} post={post} />}
      {session.role === 'judge' && <JudgeDashboard state={state} judgeUsername={session.username} post={post} />}
    </main>
  </div>
}

function Login({loginRole,selectRole,username,password,setUsername,setPassword,login,error,eventRunning}:{loginRole:Role;selectRole:(r:Role)=>void;username:string;password:string;setUsername:(v:string)=>void;setPassword:(v:string)=>void;login:(e:React.FormEvent)=>void;error:string;eventRunning:boolean}) {
  const roles:[Role,string,React.ReactNode][] = [
    ['team','Team',<Users size={18}/>],['organizer','Organizer',<BriefcaseBusiness size={18}/>],['judge','Judge',<Gavel size={18}/>],['admin','Admin',<ShieldCheck size={18}/>]
  ]
  return <div className="login-page">
    <section className="login-brand">
      <div className="brand-mark"><div className="piece piece-a"></div><div className="piece piece-b"></div><div className="piece piece-c"></div></div>
      <div>
        <p className="eyebrow">THE BIG HEIST</p>
        <h1>MISSING<br/><span>PIECES</span></h1>
      </div>
      <p className="brand-copy">Every fragment matters. Connect the truth before the clock runs out.</p>
      <div className="brand-footer"><span>EVENT OPERATIONS</span><span>90:00</span></div>
    </section>
    <section className="login-panel">
      <div className="login-card">
        <div className="login-heading"><span className="tiny-label">SECURE ACCESS</span><h2>Enter the control room</h2></div>
        <div className="role-grid">
          {roles.map(([role,label,icon])=> <button key={role} className={loginRole===role?'role active':'role'} onClick={()=>selectRole(role)}>{icon}<span>{label}</span></button>)}
        </div>
        <form onSubmit={login}>
          <label>Username<div className="input-wrap"><Users size={16}/><input value={username} onChange={e=>setUsername(e.target.value)} /></div></label>
          <label>Password<div className="input-wrap"><LockKeyhole size={16}/><input type="password" value={password} onChange={e=>setPassword(e.target.value)} /></div></label>
          {loginRole==='team'&&!eventRunning&&<p className="login-error">Team login is available only while the event timer is running.</p>}
          {error && <p className="login-error">{error}</p>}
          <button className="primary login-button" type="submit" disabled={loginRole==='team'&&!eventRunning}>Enter {loginRole}<ArrowRightLeft size={16}/></button>
        </form>
      </div>
    </section>
  </div>
}

function Sidebar({role,username,teamCode,logout}:{role:Role;username:string;teamCode?:string;logout:()=>void}) {
  const labels:Record<Role,string> = {team:`Team ${teamCode}`,organizer:'Event Control',judge:'Judging Panel',admin:'Master Control'}
  return <aside className="sidebar">
    <div className="side-brand"><div className="mini-piece">◆</div><div><strong>MISSING</strong><span>PIECES</span></div></div>
    <nav>
      <button className="nav-item active"><LayoutDashboard size={17}/><span>{labels[role]}</span></button>
    </nav>
    <div className="side-bottom">
      <div className="profile"><div className="avatar">{username.slice(0,2).toUpperCase()}</div><div><strong>{username}</strong><span>{role}</span></div></div>
      <button className="logout" onClick={logout}>Sign out <ChevronRight size={15}/></button>
    </div>
  </aside>
}

function Topbar({state,role}:{state:State;role:Role}) {
  const remaining = Math.max(0,state.event.duration-state.event.elapsed)
  return <header className="topbar">
    <div><span className="tiny-label">LIVE EVENT</span><h2>{state.settings.case_title}</h2></div>
    <div className="top-actions">
      <div className={`status-pill ${state.event.status}`}><span></span>{state.event.status}</div>
      <div className="timer"><Clock3 size={18}/><strong>{formatTime(remaining)}</strong><span>{role === 'team' ? 'remaining' : 'remaining'}</span></div>
      <button className="icon-button"><Bell size={18}/><i></i></button>
    </div>
  </header>
}

function MissionUpdate({text,close}:{text:string;close:()=>void}) {
  return <div className="modal-backdrop"><div className="update-modal">
    <div className="update-icon"><Bell size={24}/></div><span className="tiny-label">MISSION UPDATE · MINUTE 32</span>
    <h2>The picture has changed</h2><p>{text}</p>
    <button className="primary" onClick={close}>Acknowledge <Check size={16}/></button>
  </div></div>
}

function TeamDashboard({state,teamCode,sessionToken,post}:{state:State;teamCode:string;sessionToken:string;post:Post}) {
  const [tab,setTab] = useState('Case Study')
  const team = state.teams.find(t=>t.code===teamCode)
  if (!team) return <div className="loading"><p>Team account is not assigned to a registered team.</p></div>
  const tabs=['Case Study','Data Vault','Exchange','Submit']
  return <>
    <div className="team-strip">
      <div><span className="tiny-label">ASSIGNED DEPARTMENT</span><h3>{team.department}</h3></div>
      <div className="credit-card"><Coins size={20}/><div><span>Information Credits</span><strong>{team.credits}</strong></div></div>
    </div>
    <div className="tab-row">{tabs.map(t=><button key={t} className={tab===t?'tab active':'tab'} onClick={()=>setTab(t)}>{t}</button>)}</div>
    {tab==='Case Study' && <CaseStudy state={state} teamCode={teamCode} sessionToken={sessionToken} />}
    {tab==='Data Vault' && <DataVault state={state} team={team} sessionToken={sessionToken} post={post}/>} 
    {tab==='Exchange' && <Exchange state={state} team={team} post={post}/>} 
    {tab==='Submit' && <Submit state={state} team={team} sessionToken={sessionToken} post={post}/>}
  </>
}

function CaseStudy({state,teamCode,sessionToken}:{state:State;teamCode:string;sessionToken:string}) {
  const assignedQuestion=state.teamQuestions.find(item=>item.team_code===teamCode)?.question || 'Question pending assignment.'
  const [loadedExtension,setLoadedExtension]=useState<{teamCode:string;value:string}|null>(null)
  const [extensionError,setExtensionError]=useState('')

  useEffect(() => {
    let active = true
    setLoadedExtension(null)
    setExtensionError('')
    const receiveExtension = (data:{caseExtension:string}) => {
      setLoadedExtension({teamCode,value:data.caseExtension})
      setExtensionError('')
    }
    socket.on('teamCaseExtension',receiveExtension)
    getTeamCaseExtension(teamCode,sessionToken)
      .then(value=>{if(active)setLoadedExtension({teamCode,value})})
      .catch(error=>{if(active)setExtensionError(error.message)})
    return () => {
      active = false
      socket.off('teamCaseExtension',receiveExtension)
    }
  },[teamCode,sessionToken])

  const caseExtension=loadedExtension?.teamCode===teamCode ? loadedExtension.value : ''

  return <div className="content-grid case-grid">
    <section className="panel main-panel"><div className="panel-heading"><div><span className="tiny-label">PRIMARY BRIEF</span><h3>{state.settings.case_title}</h3></div><span className="lock-label"><LockKeyhole size={13}/> CONFIDENTIAL</span></div>
      <p className="case-copy">{state.settings.case_study}</p>
      <div className="private-extension"><div className="private-extension-heading"><span><LockKeyhole size={14}/> TEAM-ONLY CASE EXTENSION</span><span>CONFIDENTIAL</span></div>
        {extensionError ? <p className="private-extension-status">{extensionError}</p> : loadedExtension?.teamCode!==teamCode ? <p className="private-extension-status">Loading confidential case extension…</p> : caseExtension ? <p>{caseExtension}</p> : <p className="private-extension-status">No confidential extension has been assigned to your team yet.</p>}
      </div>
      <div className="question-box"><span>Decision question</span><h3>{assignedQuestion}</h3></div>
    </section>
    <section className="panel"><div className="panel-heading"><div><span className="tiny-label">RELIABILITY</span><h3>Evidence status</h3></div></div>
      <div className="status-list">
        <Reliability label="VERIFIED" text="High confidence" tone="green" />
        <Reliability label="INCOMPLETE" text="Partial picture" tone="amber" />
        <Reliability label="UNVERIFIED" text="Needs checking" tone="blue" />
        <Reliability label="OUTDATED" text="May no longer apply" tone="red" />
      </div>
    </section>
  </div>
}
function Reliability({label,text,tone}:{label:string;text:string;tone:string}) { return <div className="reliability"><span className={`dot ${tone}`}></span><strong>{label}</strong><p>{text}</p></div> }

function DataVault({state,team,sessionToken,post}:{state:State;team:Team;sessionToken:string;post:Post}) {
  const purchased = new Set(state.purchases.filter(p=>p.team_code===team.code).map(p=>p.vault_id))
  const [notice,setNotice]=useState('')
  const [itemDetails,setItemDetails]=useState<Record<number,string>>({})
  const purchasedIds=Array.from(purchased).sort((a,b)=>a-b).join(',')
  useEffect(()=>{
    let active=true
    setItemDetails({})
    if(!state.event.vault_unlocked) {
      setNotice('')
      return ()=>{active=false}
    }
    getTeamVaultDetails(team.code,sessionToken)
      .then(items=>{
        if(!active)return
        const nextDetails:Record<number,string>={}
        items.forEach(item=>{nextDetails[item.id]=item.detail})
        setItemDetails(nextDetails)
      })
      .catch(error=>{if(active)setNotice(error.message)})
    return ()=>{active=false}
  },[team.code,sessionToken,state.event.vault_unlocked,purchasedIds])
  const buy = async (id:number) => { try{await post(`/api/vault/${id}/purchase`,{teamCode:team.code});setNotice('Information acquired')}catch(e:any){setNotice(e.message)} }
  if(!state.event.vault_unlocked) return <><div className="content-heading"><div><span className="tiny-label">DATA VAULT</span><h3>Restricted intelligence</h3></div></div><section className="panel vault-lock-panel"><Database size={22}/><p>The Data Vault has not been unlocked by the Admin yet.</p></section></>
  return <><div className="content-heading"><div><span className="tiny-label">DATA VAULT</span><h3>Restricted intelligence</h3></div>{notice&&<div className="notice">{notice}</div>}</div>
    <div className="vault-grid">{state.vault.map(item=>{
      const owned=purchased.has(item.id)
      return <article className={`vault-card ${owned?'owned':''}`} key={item.id}><div className="vault-top"><Database size={18}/><span className={`reliability-tag ${item.reliability.toLowerCase()}`}>{item.reliability}</span></div>
        <h3>{item.title}</h3><p>{owned?(itemDetails[item.id]||'Loading purchased intelligence…'):'Access this item to reveal its classified intelligence.'}</p>
        <div className="vault-foot"><span><Coins size={14}/>{item.cost} credits</span><button disabled={owned||team.credits<item.cost} onClick={()=>buy(item.id)}>{owned?<><Check size={14}/> Owned</>:<>Unlock <ChevronRight size={14}/></>}</button></div>
      </article>
    })}</div></>
}

function Exchange({state,team,post}:{state:State;team:Team;post:Post}) {
  const recipientCodes=state.teams.filter(t=>t.code!==team.code).map(t=>t.code)
  const recipientKey=recipientCodes.join('|')
  const [inviteTo,setInviteTo] = useState(recipientCodes[0] || '')
  const [transferTo,setTransferTo] = useState(recipientCodes[0] || '')
  const [amount,setAmount] = useState(1); const [slot,setSlot] = useState('09:40'); const [message,setMessage] = useState('')
  const [transferring,setTransferring] = useState(false)
  useEffect(()=>{
    if(!recipientCodes.includes(inviteTo)) setInviteTo(recipientCodes[0] || '')
    if(!recipientCodes.includes(transferTo)) setTransferTo(recipientCodes[0] || '')
  },[recipientKey])
  const sendInvite=()=>post('/api/invites',{from:team.code,to:inviteTo,slot})
  const [transferMessage,setTransferMessage]=useState('')
  const canTransfer=Boolean(state.event.credit_transfer_enabled&&transferTo&&Number.isSafeInteger(amount)&&amount>0&&amount<=team.credits&&!transferring)
  const transfer=async()=>{
    if(!canTransfer) return
    setTransferring(true)
    setTransferMessage('')
    try { await post('/api/transfer',{to:transferTo,amount,note:'Information exchange'}); setTransferMessage('Credits transferred') }
    catch(error:any) { setTransferMessage(error.message) }
    finally { setTransferring(false) }
  }
  const sendMessage=()=>{if(message.trim()) {post('/api/messages',{team:team.code,content:message});setMessage('')}}
  const invites=state.invites.filter(i=>i.from_team===team.code||i.to_team===team.code)
  return <div className="content-grid exchange-grid">
    <section className="panel"><div className="panel-heading"><div><span className="tiny-label">TRADE DESK</span><h3>Request a meeting</h3></div></div>
      <div className="form-grid"><label>Team<select value={inviteTo} onChange={e=>setInviteTo(e.target.value)}>{state.teams.filter(t=>t.code!==team.code).map(t=><option key={t.code} value={t.code}>{t.name}</option>)}</select></label><label>Time slot<input value={slot} onChange={e=>setSlot(e.target.value)} /></label></div>
      <button className="primary full" onClick={sendInvite} disabled={!inviteTo}>Send invitation <Send size={15}/></button>
      <div className="request-list">{invites.map(i=>{const mine=i.to_team===team.code;return <div className="request" key={i.id}><div><strong>{i.from_team} → {i.to_team}</strong><span>{i.slot} · {i.status}</span></div>{mine&&i.status==='pending'&&<div className="request-actions"><button onClick={()=>post(`/api/invites/${i.id}/status`,{status:'accepted'})}><Check size={14}/></button><button onClick={()=>post(`/api/invites/${i.id}/status`,{status:'rejected'})}><X size={14}/></button></div>}</div>})}</div>
    </section>
    <section className="panel"><div className="panel-heading"><div><span className="tiny-label">CREDIT TRANSFER</span><h3>Exchange information</h3></div></div>
      <div className="form-grid"><label>Send to<select value={transferTo} onChange={e=>setTransferTo(e.target.value)}>{state.teams.filter(t=>t.code!==team.code).map(t=><option key={t.code} value={t.code}>{t.name}</option>)}</select></label><label>Credits<input type="number" min="1" max={team.credits} step="1" value={amount} onChange={e=>setAmount(Number(e.target.value))}/></label></div>
      <button className="secondary full" onClick={transfer} disabled={!canTransfer}>{transferring?'Transferring…':'Transfer credits'} <ArrowRightLeft size={15}/></button>
      {!state.event.credit_transfer_enabled?<div className="submission-message" role="status">Time for trading data is over</div>:transferMessage&&<div className="submission-message" role="status">{transferMessage}</div>}
      <div className="chat-box"><div className="chat-messages">{state.messages.slice(0,8).map(m=><div className={m.team===team.code?'message mine':'message'} key={m.id}><strong>Team {m.team}</strong><p>{m.content}</p></div>)}</div><div className="chat-input"><input placeholder="Write an update…" value={message} onChange={e=>setMessage(e.target.value)}/><button onClick={sendMessage}><Send size={15}/></button></div></div>
    </section>
  </div>
}

function Submit({state,team,sessionToken,post}:{state:State;team:Team;sessionToken:string;post:Post}) {
  const [decision,setDecision] = useState(''); const [evidence,setEvidence] = useState(''); const [risks,setRisks] = useState('')
  const [message,setMessage] = useState('')
  const [draftLoading,setDraftLoading] = useState(true)
  const [savingDraft,setSavingDraft] = useState(false)
  const [submitting,setSubmitting] = useState(false)
  const existing=state.submissions.find(submission=>submission.team_code===team.code)
  const eventRunning=state.event.status==='running'&&state.event.elapsed<state.event.duration
  useEffect(()=>{
    let active=true
    getTeamSubmissionDraft(sessionToken)
      .then(draft=>{
        if(!active||!draft) return
        setDecision(draft.decision)
        setEvidence(draft.evidence)
        setRisks(draft.risks)
      })
      .catch(error=>{if(active)setMessage(error.message)})
      .finally(()=>{if(active)setDraftLoading(false)})
    return ()=>{active=false}
  },[sessionToken,team.code])
  const saveDraft=async()=>{
    if(existing||draftLoading||savingDraft) return
    setSavingDraft(true)
    setMessage('')
    try {
      await post('/api/submission-draft',{decision,evidence,risks})
      setMessage('Draft saved. It has not been submitted for judging.')
    } catch(error:any) {
      setMessage(error.message)
    } finally {
      setSavingDraft(false)
    }
  }
  const submit=async()=>{
    if(submitting||savingDraft||draftLoading) return
    if(existing) { setMessage('This team has already submitted'); return }
    if(!eventRunning) { setMessage('Submissions are available only while the event timer is running'); return }
    if(!decision.trim() || !evidence.trim() || !risks.trim()) { setMessage('Complete the decision, evidence, and risk fields'); return }
    setSubmitting(true)
    setMessage('')
    try { await post('/api/submissions',{teamCode:team.code,decision,evidence,risks}); setMessage('Final submission locked') }
    catch(error:any) { setMessage(error.message) }
    finally { setSubmitting(false) }
  }
  return <div className="content-grid"><section className="panel form-panel"><div className="panel-heading"><div><span className="tiny-label">FINAL ASSEMBLY</span><h3>Your team decision</h3></div>{existing&&<span className="lock-label"><LockKeyhole size={13}/> LOCKED</span>}</div>
    {existing?<div className="submitted-summary"><div className="submitted-item"><span>Submitted action</span><p>{existing.decision}</p></div><div className="submitted-item"><span>Supporting evidence</span><p>{existing.evidence}</p></div><div className="submitted-item"><span>Risk assessment</span><p>{existing.risks}</p></div></div>:<>
    {draftLoading&&<div className="submission-message" role="status">Loading saved draft…</div>}
    <label>Recommended action<textarea disabled={draftLoading} value={decision} onChange={e=>setDecision(e.target.value)} placeholder="Choose the action your team recommends…" /></label>
    <label>Supporting evidence<textarea disabled={draftLoading} value={evidence} onChange={e=>setEvidence(e.target.value)} placeholder="Reference the strongest evidence…" /></label>
    <label>Risk assessment<textarea disabled={draftLoading} value={risks} onChange={e=>setRisks(e.target.value)} placeholder="Identify uncertainty and consequences…" /></label>
    {!eventRunning&&<div className="submission-message">Submissions are locked until the timer is running.</div>}
    <div className="submission-actions">
      <button className="secondary" onClick={saveDraft} disabled={draftLoading||savingDraft||submitting}> {savingDraft?'Saving draft…':'Save draft'} <Archive size={16}/></button>
      <button className="primary" onClick={submit} disabled={!eventRunning||draftLoading||savingDraft||submitting}>{submitting?'Submitting…':'Submit once for judging'} <Trophy size={16}/></button>
    </div></>}
    {message && <div className="submission-message" role="status">{message}</div>}
  </section><section className="panel"><div className="panel-heading"><div><span className="tiny-label">PRE-SUBMISSION</span><h3>Judging criteria</h3></div></div>  <div className="criteria">{state.judgingCriteria.map((criterion,index)=><Criterion key={criterion.id} n={String(index+1).padStart(2,'0')} title={criterion.title}/>)}</div></section></div>
}
function Criterion({n,title}:{n:string;title:string}){return <div className="criterion"><span>{n}</span><strong>{title}</strong><Eye size={15}/></div>}

function AdminDashboard({state,post}:{state:State;post:Post}) {
  const [tab,setTab] = useState('Event Control')
  const [code,setCode] = useState(state.teams[0]?.code || 'A')
  const [selectedTeam,setSelectedTeam] = useState(state.teams[0]?.code || 'A')
  const [credits,setCredits] = useState(10)
  const [newUsername,setNewUsername] = useState('')
  const [newPassword,setNewPassword] = useState('')
  const [displayName,setDisplayName] = useState('')
  const [newRole,setNewRole] = useState<Role>('team')
  const [newTeamCode,setNewTeamCode] = useState(state.teams[0]?.code || 'A')
  const [teamName,setTeamName] = useState('')
  const [department,setDepartment] = useState('General')
  const [teamCredits,setTeamCredits] = useState(10)
  const [members,setMembers] = useState(['','',''])
  const [accountMessage,setAccountMessage] = useState('')
  const [issuedCredential,setIssuedCredential] = useState<{username:string;password:string}|null>(null)
  const [criterionTitle,setCriterionTitle] = useState('')
  const [criterionDescription,setCriterionDescription] = useState('')
  const [criterionMessage,setCriterionMessage] = useState('')
  const [minutesToAdd,setMinutesToAdd] = useState(5)
  const [timeMessage,setTimeMessage] = useState('')
  const [tradingAccessMessage,setTradingAccessMessage] = useState('')
  const [editingCredentialId,setEditingCredentialId] = useState<number|null>(null)
  const [credentialDraft,setCredentialDraft] = useState({username:'',displayName:'',password:''})
  const [credentialMessage,setCredentialMessage] = useState('')
  const control=(action:string)=>post('/api/event/control',{action})
  const adjust=()=>post('/api/admin/credit',{code,amount:credits,action:'set'})
  const updateTradingControls=async(update:{creditTransferEnabled?:boolean;vaultUnlocked?:boolean})=>{
    setTradingAccessMessage('')
    try {
      await post('/api/admin/trading-controls',update)
      setTradingAccessMessage('Access settings updated')
    } catch(error:any) { setTradingAccessMessage(error.message) }
  }
  const addEventTime=async()=>{
    if(!Number.isSafeInteger(minutesToAdd)||minutesToAdd<1||minutesToAdd>1440) {
      setTimeMessage('Enter a whole number from 1 to 1440 minutes')
      return
    }
    try {
      await post('/api/admin/time',{minutes:minutesToAdd})
      setTimeMessage(`${minutesToAdd} minute${minutesToAdd===1?'':'s'} added to the event duration`)
    } catch(error:any) { setTimeMessage(error.message) }
  }
  const resetScope=async(scope:string,label:string,body:any={})=>{
    if(!window.confirm(`Reset ${label}? This action cannot be undone.`)) return
    await post(`/api/reset/${scope}`,body)
  }

  const addCriterion=async()=>{
    if(!criterionTitle.trim()) { setCriterionMessage('Criterion title is required'); return }
    try {
      await post('/api/judging-criteria',{title:criterionTitle.trim(),description:criterionDescription.trim()})
      setCriterionTitle(''); setCriterionDescription(''); setCriterionMessage('Criterion added')
    } catch(error:any) { setCriterionMessage(error.message) }
  }

  const createAccount=async()=>{
    if (!newUsername.trim() || !newPassword.trim()) { setAccountMessage('Username and password are required'); return }
    if (newPassword.length<12) { setAccountMessage('Use a password with at least 12 characters'); return }
    if (!displayName.trim()) { setAccountMessage(newRole === 'team' ? 'Team name is required' : 'Name is required'); return }
    if (newRole === 'team' && !teamName.trim()) { setAccountMessage('Team name is required'); return }
    try {
      const credential={username:newUsername.trim(),password:newPassword}
      await post('/api/admin/users',{username:newUsername.trim(),password:newPassword,role:newRole,displayName:displayName.trim(),teamCode:newTeamCode,teamName:newRole==='team'?teamName.trim():undefined,department:newRole==='team'?department:'General',credits:newRole==='team'?teamCredits:10,members:newRole==='team'?members:[]})
      setIssuedCredential(credential)
      setNewUsername(''); setNewPassword(''); setDisplayName(''); setMembers(['','','']); setAccountMessage('Credential issued. Copy the one-time password below.')
    } catch (error:any) { setAccountMessage(error.message) }
  }

  const editCredential=(user:State['users'][number])=>{
    setEditingCredentialId(user.id)
    setCredentialDraft({username:user.username,displayName:user.display_name || '',password:''})
    setCredentialMessage('')
  }

  const saveCredential=async(user:State['users'][number])=>{
    if(!credentialDraft.username.trim()) { setCredentialMessage('Username is required'); return }
    try {
      await post(`/api/admin/users/${user.id}`,{
        username:credentialDraft.username.trim(),
        displayName:credentialDraft.displayName.trim(),
        password:credentialDraft.password,
        active:user.active
      })
      setEditingCredentialId(null)
      setCredentialDraft({username:'',displayName:'',password:''})
      setCredentialMessage('Credential updated')
    } catch(error:any) { setCredentialMessage(error.message) }
  }

  const toggleCredential=async(user:State['users'][number])=>{
    try {
      await post(`/api/admin/users/${user.id}`,{
        active:user.active ? 0 : 1
      })
      setCredentialMessage(`${user.username} ${user.active ? 'deactivated' : 'activated'}`)
    } catch(error:any) { setCredentialMessage(error.message) }
  }

  const unlockCredential=async(user:State['users'][number])=>{
    try {
      await post(`/api/admin/users/${user.id}`,{locked:false})
      setCredentialMessage(`${user.username} profile unlocked`)
    } catch(error:any) { setCredentialMessage(error.message) }
  }

  const selected=state.teams.find(team=>team.code===selectedTeam)
  const selectedMembers=state.teamMembers.filter(member=>member.team_code===selectedTeam)
  const teamTransactions=state.transactions.filter(log=>log.from_team===selectedTeam||log.to_team===selectedTeam||log.to_team===selectedTeam)
  const teamPurchases=state.purchases.filter(purchase=>purchase.team_code===selectedTeam)
  const teamSubmissions=state.submissions.filter(submission=>submission.team_code===selectedTeam)
  const elapsedPercent=state.event.elapsed/state.event.duration*100
  const selectedResult=getTeamResult(state,selectedTeam)

  return <div className="dashboard">
    <div className="tab-row admin-tab-row">
      {['Event Control','Teams','Credentials','Judging','Trading & Vault'].map(page=><button key={page} className={tab===page?'tab active':'tab'} onClick={()=>setTab(page)}>{page}</button>)}
    </div>
    {tab==='Event Control'&&<>
    <section className="control-hero"><div><span className="tiny-label">MASTER CONTROL</span><h3>{state.event.status==='running'?'Event live':state.event.status==='paused'?'Event paused':state.event.status==='ended'?'Event ended':'Event ready'}</h3><p>Elapsed {formatTime(state.event.elapsed)} / {formatTime(state.event.duration)}</p></div><div className="master-controls"><button className="control-start" onClick={()=>control('start')}><Play size={16}/>Start</button><button onClick={()=>control('pause')}><Pause size={16}/>Pause</button><button onClick={()=>control('end')}><Square size={16}/>End</button><button onClick={()=>control('reset')}><RotateCcw size={16}/>Reset Clock</button><button className="reset-master" onClick={()=>resetScope('master','the complete event')}><RotateCcw size={16}/>Reset Everything</button></div></section>
    <div className="progress-track"><span style={{width:`${elapsedPercent}%`}}></span><i style={{left:'35.555%'}}></i></div>
    <section className="panel form-panel timer-extension-panel"><div className="panel-heading"><div><span className="tiny-label">MANUAL TIME ADJUSTMENT</span><h3>Extend event timer</h3></div><span className="lock-label">Admin only</span></div><div className="timer-extension-controls"><label>Minutes to add<input type="number" min="1" max="1440" step="1" value={minutesToAdd} onChange={e=>setMinutesToAdd(Number(e.target.value))}/></label><button className="primary" onClick={addEventTime}>Add time <Clock3 size={15}/></button></div>{timeMessage&&<div className="submission-message">{timeMessage}</div>}</section>
    <div className="metrics-grid"><Metric icon={<Users/>} label="Active teams" value={String(state.teams.length)} tone="purple"/><Metric icon={<Coins/>} label="Credits distributed" value={String(state.teams.reduce((a,t)=>a+t.credits,0))} tone="gold"/><Metric icon={<Database/>} label="Vault unlocks" value={String(state.purchases.length)} tone="blue"/><Metric icon={<FileText/>} label="Submissions" value={String(state.submissions.length)} tone="green"/></div>
    </>}

    {tab!=='Event Control'&&tab!=='Trading & Vault'&&<div className="content-grid admin-grid">
      {tab==='Teams'&&<section className="panel">
        <div className="panel-heading"><div><span className="tiny-label">TEAM MONITOR</span><h3>Wallet control</h3></div><button className="reset-button" onClick={()=>resetScope('wallet','all team wallets')}><RotateCcw size={13}/>Reset wallets</button></div>
        <div className="team-monitor">{state.teams.map(t=><button className={`monitor-row team-log-button ${selectedTeam===t.code?'selected':''}`} key={t.code} onClick={()=>setSelectedTeam(t.code)}><div className="team-badge">{t.code}</div><div><strong>{t.name}</strong><span>{t.department}</span></div><strong className="row-credit"><Coins size={14}/>{t.credits}</strong><ChevronRight size={14}/></button>)}</div>
        <div className="form-grid"><label>Team<select value={code} onChange={e=>setCode(e.target.value)}>{state.teams.map(t=><option key={t.code} value={t.code}>{t.name}</option>)}</select></label><label>Set credits<input type="number" value={credits} onChange={e=>setCredits(Number(e.target.value))}/></label></div>
        <button className="secondary full" onClick={adjust}>Apply credit change</button>
      </section>}

      {tab==='Credentials'&&<section className="panel credential-form-panel">
        <div className="panel-heading"><div><span className="tiny-label">CREDENTIAL ISSUANCE</span><h3>Issue account</h3></div></div>
        <label>Name<input value={displayName} onChange={e=>setDisplayName(e.target.value)} placeholder={newRole==='team'?'Team display name':newRole==='organizer'?'Organizer name':'Judge name'}/></label>
        <div className="form-grid"><label>Username<input value={newUsername} onChange={e=>setNewUsername(e.target.value)} placeholder="Username"/></label><label>Password<input type="password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="Password"/></label></div>
        <div className="form-grid"><label>Role<select value={newRole} onChange={e=>{setNewRole(e.target.value as Role);setDisplayName('')}}><option value="team">Team</option><option value="organizer">Organizer</option><option value="judge">Judge</option><option value="admin">Admin</option></select></label>{newRole==='team'&&<label>Team code<input value={newTeamCode} onChange={e=>setNewTeamCode(e.target.value.toUpperCase())} placeholder="A"/></label>}</div>
        {newRole==='team'&&<div className="team-issuance-fields">
          <div className="form-grid"><label>Team name<input value={teamName} onChange={e=>setTeamName(e.target.value)} placeholder="Team A"/></label><label>Department<input value={department} onChange={e=>setDepartment(e.target.value)} placeholder="General"/></label></div>
          <label>Starting credits<input type="number" min="0" value={teamCredits} onChange={e=>setTeamCredits(Number(e.target.value))}/></label>
          <div className="member-editor"><div className="member-editor-heading"><span>Team members (3–5)</span><div><button type="button" onClick={()=>{if(members.length>3)setMembers(members.slice(0,-1))}} disabled={members.length<=3} aria-label="Remove team member">−</button><strong>{members.length}</strong><button type="button" onClick={()=>{if(members.length<5)setMembers([...members,''])}} disabled={members.length>=5} aria-label="Add team member">+</button></div></div><div className="member-input-grid">{members.map((name,index)=><label key={index}>Member {index+1}<input value={name} onChange={e=>setMembers(members.map((member,memberIndex)=>memberIndex===index?e.target.value:member))} placeholder={`Member ${index+1} name`}/></label>)}</div></div>
        </div>}
        {accountMessage&&<div className="notice">{accountMessage}</div>}
        {issuedCredential&&<div className="notice" role="status">One-time password for <strong>{issuedCredential.username}</strong>: <code>{issuedCredential.password}</code>. Save it now; it cannot be viewed again.</div>}
        <button className="primary full" onClick={createAccount}>Issue & store credential <ShieldCheck size={15}/></button>
      </section>}

      {tab==='Judging'&&<section className="panel form-panel admin-full-panel"><div className="panel-heading"><div><span className="tiny-label">JUDGING RUBRIC</span><h3>Marking criteria</h3></div></div>
        <div className="criteria-editor-list">{state.judgingCriteria.map((criterion,index)=><div className="criterion-editor-row" key={criterion.id}><span>{String(index+1).padStart(2,'0')}</span><div><strong>{criterion.title}</strong><p>{criterion.description}</p></div><button type="button" onClick={async()=>{const title=window.prompt('Criterion title',criterion.title)?.trim(); if(!title)return; const description=window.prompt('Criterion description',criterion.description||'')?.trim()||''; await post(`/api/judging-criteria/${criterion.id}`,{title,description})}}>Edit</button><button type="button" onClick={async()=>{if(window.confirm(`Remove ${criterion.title}?`)) await post(`/api/judging-criteria/${criterion.id}/remove`,{})}}>Remove</button></div>)}</div>
        <label>Criterion title<input value={criterionTitle} onChange={e=>setCriterionTitle(e.target.value)} placeholder="e.g. Boardroom clarity"/></label>
        <label>Criterion description<textarea value={criterionDescription} onChange={e=>setCriterionDescription(e.target.value)} placeholder="How judges should assess this criterion"/></label>
        {criterionMessage&&<div className="notice">{criterionMessage}</div>}
        <button className="primary full" onClick={addCriterion}>Add criterion <Check size={15}/></button>
      </section>}

      {tab==='Credentials'&&<section className="panel"><div className="panel-heading"><div><span className="tiny-label">STORED ACCOUNTS</span><h3>{state.users?.length || 0} credentials</h3></div><button className="reset-button" onClick={()=>resetScope('credentials','all issued credentials')}><RotateCcw size={13}/>Reset credentials</button></div>
        {credentialMessage&&<div className="notice">{credentialMessage}</div>}
        <div className="credential-list">{state.users?.map(user=><div key={user.id}>
          <div className={`credential-row ${user.active?'':'inactive'}`}>
            <div className="credential-avatar">{(user.display_name||user.username).slice(0,2).toUpperCase()}</div>
            <div><strong>{user.display_name||user.username}</strong><span>{user.username} · {user.role}{user.team_code ? ` · Team ${user.team_code}` : ''}</span><span className={`credential-status ${user.locked?'inactive':user.active?'active':'inactive'}`}>{user.locked?'Locked':user.active?'Active':'Inactive'}</span>{Boolean(user.locked)&&<span>{user.lock_reason || 'Tab security violation'} · {user.lock_count} violation(s)</span>}<span>Password is securely stored and cannot be viewed.</span></div>
            <div className="credential-actions"><button type="button" className="reset-button" onClick={()=>editCredential(user)}>Edit</button>{Boolean(user.locked)&&<button type="button" className="primary" onClick={()=>unlockCredential(user)}>Unlock</button>}<button type="button" className={`reset-button ${user.active?'reset-master':''}`} onClick={()=>toggleCredential(user)}>{user.active?'Deactivate':'Activate'}</button></div>
          </div>
          {editingCredentialId===user.id&&<div className="credential-editor">
            <div className="form-grid"><label>Display name<input value={credentialDraft.displayName} onChange={e=>setCredentialDraft(current=>({...current,displayName:e.target.value}))}/></label><label>Username<input value={credentialDraft.username} onChange={e=>setCredentialDraft(current=>({...current,username:e.target.value}))}/></label></div>
            <label>New password<input type="password" value={credentialDraft.password} onChange={e=>setCredentialDraft(current=>({...current,password:e.target.value}))} placeholder="Leave blank to keep current password"/></label>
            <div className="credential-editor-actions"><button type="button" className="primary" onClick={()=>saveCredential(user)}>Save changes <Check size={14}/></button><button type="button" className="secondary" onClick={()=>setEditingCredentialId(null)}>Cancel</button></div>
          </div>}
        </div>)}</div>
      </section>}

      {tab==='Teams'&&<section className="panel activity-panel"><div className="panel-heading"><div><span className="tiny-label">SELECTED TEAM LOG</span><h3>{selected?.name || 'Team'}</h3></div><div className="panel-heading-actions"><strong className="row-credit"><Coins size={14}/>{selected?.credits ?? 0}</strong><button className="reset-button" disabled={!selected} onClick={()=>resetScope('logs',`${selected?.name || 'team'} activity and owned Data Vault items`,{teamCode:selectedTeam})}><RotateCcw size={13}/>Reset logs</button><button className="reset-button" onClick={()=>resetScope('submissions','all team submissions')}><RotateCcw size={13}/>Reset submissions</button></div></div>
        {selected&&<><div className="team-member-list"><span>Members</span><div>{selectedMembers.length?selectedMembers.map(member=><b key={member.member_order}>{member.member_name}</b>):<p>No members issued</p>}</div></div>
        <div className="result-summary"><div><span>Submission</span><strong>{formatSubmissionTime(selectedResult.submission?.submitted_at)}</strong></div><div><span>Combined average</span><strong>{selectedResult.judgeCount ? `${selectedResult.total.toFixed(2)} / ${state.judgingCriteria.length*5}` : '—'}</strong></div><div><span>Judge average</span><strong>{selectedResult.average ? `${selectedResult.average.toFixed(2)} / 5` : '—'} · {selectedResult.judgeCount} judges</strong></div></div>
        <div className="criterion-results">{state.judgingCriteria.map(criterion=>{const result=selectedResult.scores.find(item=>item.criterion_id===criterion.id);return <div key={criterion.id}><span>{criterion.title}</span><strong>{result?.judgeCount ? `${result.score.toFixed(2)} / 5 · ${result.judgeCount} judges` : 'Not scored'}</strong></div>})}</div>
        <div className="activity-list">
          {teamSubmissions.map(log=><div className="activity" key={`submission-${log.id}`}><div className="activity-icon"><FileText size={14}/></div><div><strong>Final submission</strong><span>{log.decision?.slice(0,70)||'Decision submitted'}</span></div></div>)}
          {teamPurchases.map(log=><div className="activity" key={`purchase-${log.id}`}><div className="activity-icon"><Database size={14}/></div><div><strong>Data Vault purchase</strong><span>Vault item #{log.vault_id}</span></div></div>)}
          {teamTransactions.map((log,index)=><div className="activity" key={`transaction-${index}`}><div className="activity-icon"><ArrowRightLeft size={14}/></div><div><strong>{log.from_team} → {log.to_team}</strong><span>{log.note}</span></div><b>{log.amount} cr</b></div>)}
          {!teamSubmissions.length&&!teamPurchases.length&&!teamTransactions.length&&<div className="empty-state compact"><p>No team activity recorded.</p></div>}
        </div></>}
      </section>}
    </div>}
    {tab==='Trading & Vault'&&<div className="content-grid admin-access-grid">
      <section className="panel admin-access-card">
        <div className="panel-heading"><div><span className="tiny-label">CREDIT TRANSFER</span><h3>Trading window</h3></div><span className={`admin-access-state ${state.event.credit_transfer_enabled?'open':'closed'}`}>{state.event.credit_transfer_enabled?'Open':'Stopped'}</span></div>
        <p>Stop teams from transferring credits when the trading period ends. Closed transfers show “Time for trading data is over.”</p>
        <button className={state.event.credit_transfer_enabled?'reset-button reset-master':'primary'} onClick={()=>updateTradingControls({creditTransferEnabled:!state.event.credit_transfer_enabled})}>{state.event.credit_transfer_enabled?'Stop credit transfers':'Reopen credit transfers'} <ArrowRightLeft size={15}/></button>
      </section>
      <section className="panel admin-access-card">
        <div className="panel-heading"><div><span className="tiny-label">RESTRICTED INTELLIGENCE</span><h3>Data Vault access</h3></div><span className={`admin-access-state ${state.event.vault_unlocked?'open':'closed'}`}>{state.event.vault_unlocked?'Unlocked':'Locked'}</span></div>
        <p>Control whether teams can open the Data Vault and purchase restricted evidence.</p>
        <button className={state.event.vault_unlocked?'reset-button reset-master':'primary'} onClick={()=>updateTradingControls({vaultUnlocked:!state.event.vault_unlocked})}>{state.event.vault_unlocked?'Lock Data Vault':'Unlock Data Vault'} <Database size={15}/></button>
      </section>
      {tradingAccessMessage&&<div className="notice admin-access-message" role="status">{tradingAccessMessage}</div>}
    </div>}
  </div>
}

function Metric({icon,label,value,tone}:{icon:React.ReactNode;label:string;value:string;tone:string}) {
  return <div className="metric"><div className={`metric-icon ${tone}`}>{icon}</div><div><span>{label}</span><strong>{value}</strong></div></div>
}

function OrganizerDashboard({state,post,sessionToken}:{state:State;post:Post;sessionToken:string}) {
  const [tab,setTab] = useState('Case Content')
  const [title,setTitle] = useState(state.settings.case_title)
  const [study,setStudy] = useState(state.settings.case_study)
  const [vaultTitle,setVaultTitle] = useState('')
  const [vaultDetail,setVaultDetail] = useState('')
  const [vaultCost,setVaultCost] = useState(4)
  const [vaultDepartment,setVaultDepartment] = useState('General')
  const [teamCode,setTeamCode] = useState('E')
  const [teamName,setTeamName] = useState('Team E')
  const [department,setDepartment] = useState('Special Operations')
  const [teamMessage,setTeamMessage] = useState('')
  const [issuedTeamCredential,setIssuedTeamCredential] = useState<{username:string;password:string}|null>(null)
  const [questionTeam,setQuestionTeam] = useState(state.teams[0]?.code || '')
  const [teamQuestion,setTeamQuestion] = useState(state.teamQuestions.find(item=>item.team_code===state.teams[0]?.code)?.question || '')
  const [teamCaseExtension,setTeamCaseExtension] = useState('')
  const [teamExtensionLoading,setTeamExtensionLoading] = useState(false)
  const [teamExtensionLoadError,setTeamExtensionLoadError] = useState('')
  const [teamQuestionMessage,setTeamQuestionMessage] = useState('')
  const [caseVaultMessage,setCaseVaultMessage] = useState('')
  const [missionText,setMissionText] = useState(state.event.mission_update)
  const teamCodes=state.teams.map(team=>team.code).join('|')
  const assignedTeamQuestion=state.teamQuestions.find(item=>item.team_code===questionTeam)?.question || ''

  const refreshCaseConfiguration=async()=>{
    const response=await fetch(`${API}/api/state`,{headers:{Authorization:`Bearer ${sessionToken}`}})
    if(!response.ok) throw new Error('Could not reload the reset case configuration')
    const nextState:State=await response.json()
    setTitle(nextState.settings.case_title)
    setStudy(nextState.settings.case_study)
    setTeamQuestion('')
    setTeamCaseExtension('')
  }

  const resetScope=async(scope:string,label:string)=>{
    if(!window.confirm(`Reset ${label}? This action cannot be undone.`)) return
    await post(`/api/reset/${scope}`,{})
    if(scope==='case') await refreshCaseConfiguration()
  }

  const clearCaseAndVault=async()=>{
    const confirmed=window.confirm('Reset the complete case configuration to its defaults, clear all team questions and confidential extensions, and permanently delete every Data Vault item and purchase record?')
    if(!confirmed) return
    setCaseVaultMessage('')
    try {
      await post('/api/reset/case',{})
      await post('/api/reset/vault',{})
      await refreshCaseConfiguration()
      setCaseVaultMessage('Case configuration reset; all Data Vault items and purchase records were cleared.')
    } catch(error:any) {
      setCaseVaultMessage(`Clear operation incomplete: ${error.message}. Check the case and Data Vault before retrying.`)
    }
  }

  const addTeam=async()=>{
    try {
      const result=await post('/api/teams',{code:teamCode.trim().toUpperCase(),name:teamName,department,credits:10})
      setIssuedTeamCredential(result.issuedCredential || null)
      setTeamMessage(result.issuedCredential?'Team created. Copy the one-time password below.':'Team created')
      setTeamCode('')
      setTeamName('')
      setDepartment('')
    } catch (error:any) { setTeamMessage(error.message) }
  }

  const removeTeam=async(team:Team)=>{
    if (!window.confirm(`Remove ${team.name}? This also removes its account and team activity.`)) return
    try {
      await post(`/api/teams/${team.code}/remove`,{})
      setTeamMessage(`${team.name} removed`)
    } catch (error:any) { setTeamMessage(error.message) }
  }

  const assignTeamQuestion=async()=>{
    if(!questionTeam) { setTeamQuestionMessage('Select a team'); return }
    if(!teamQuestion.trim()) { setTeamQuestionMessage('Enter a team question'); return }
    if(teamExtensionLoading || teamExtensionLoadError) { setTeamQuestionMessage('Wait for the selected team extension to load before assigning case content'); return }
    try {
      await post('/api/team-questions',{teamCode:questionTeam,question:teamQuestion,caseExtension:teamCaseExtension})
      setTeamQuestionMessage(`Question and confidential extension assigned to ${questionTeam}`)
    } catch(error:any) { setTeamQuestionMessage(error.message) }
  }

  useEffect(() => {
    let active = true
    setTeamCaseExtension('')
    setTeamExtensionLoadError('')
    setTeamExtensionLoading(Boolean(questionTeam))
    if (!questionTeam) return
    getTeamCaseExtension(questionTeam,sessionToken)
      .then(extension=>{if(active){setTeamCaseExtension(extension);setTeamExtensionLoading(false)}})
      .catch(error=>{if(active){setTeamExtensionLoadError(error.message);setTeamExtensionLoading(false)}})
    return () => { active = false }
  },[questionTeam,sessionToken])

  useEffect(() => {
    const availableTeamCodes=teamCodes ? teamCodes.split('|') : []
    if (!availableTeamCodes.length) {
      setQuestionTeam('')
      setTeamQuestion('')
      return
    }
    const nextCode = availableTeamCodes.includes(questionTeam) ? questionTeam : availableTeamCodes[0]
    if(nextCode!==questionTeam) setQuestionTeam(nextCode)
    setTeamQuestion(assignedTeamQuestion)
  }, [teamCodes,questionTeam,assignedTeamQuestion])

  return <>
    <div className="tab-row"><button className={tab==='Case Content'?'tab active':'tab'} onClick={()=>setTab('Case Content')}>Case Content</button><button className={tab==='Teams'?'tab active':'tab'} onClick={()=>setTab('Teams')}>Teams</button><button className={tab==='Data Vault'?'tab active':'tab'} onClick={()=>setTab('Data Vault')}>Data Vault</button><button className={tab==='Results'?'tab active':'tab'} onClick={()=>setTab('Results')}>Results</button></div>
    {tab==='Case Content'&&<div className="organizer-case-layout">
      <div className="content-grid"><section className="panel form-panel"><div className="panel-heading"><div><span className="tiny-label">ORGANIZER EDITOR</span><h3>Case configuration</h3></div><div className="case-config-actions"><button className="reset-button" onClick={()=>resetScope('case','the case study')}><RotateCcw size={13}/>Reset case</button><button className="reset-button reset-master" onClick={clearCaseAndVault}><Database size={13}/>Clear case + vault</button></div></div><label>Case title<input value={title} onChange={e=>setTitle(e.target.value)}/></label><label>Case study<textarea value={study} onChange={e=>setStudy(e.target.value)}/></label><button className="primary" onClick={()=>post('/api/settings',{case_title:title,case_study:study})}>Publish case <Send size={15}/></button>{caseVaultMessage&&<div className="submission-message">{caseVaultMessage}</div>}</section>
      <section className="panel form-panel mission-update-panel"><div className="panel-heading"><div><span className="tiny-label">LIVE DISRUPTION</span><h3>Mission Update</h3></div><span className="mission-time"><Clock3 size={13}/> Minute 32</span></div><label>Update message<textarea className="mission-update-text" value={missionText} onChange={e=>setMissionText(e.target.value)}/></label><div className="mission-update-actions"><button className="secondary" onClick={()=>post('/api/event/update',{elapsed:1920})}>Advance to minute 32 <Clock3 size={14}/></button><button className="primary" onClick={()=>{if(missionText.trim()) post('/api/event/update',{mission_update:missionText.trim()})}}>Push update popup <Bell size={14}/></button></div></section></div>
      <section className="panel team-question-panel"><div className="panel-heading"><div><span className="tiny-label">TEAM QUESTIONS & PRIVATE BRIEFS</span><h3>Assign team-specific case content</h3></div><span className="lock-label">{state.teams.length} teams</span></div><div className="team-question-grid"><label>Registered team<select value={questionTeam} onChange={e=>{const code=e.target.value;setQuestionTeam(code);setTeamCaseExtension('');setTeamExtensionLoadError('');setTeamExtensionLoading(Boolean(code));const assigned=state.teamQuestions.find(item=>item.team_code===code)?.question||'';setTeamQuestion(assigned)}}>{state.teams.map(team=><option key={team.code} value={team.code}>{team.name} · {team.code}</option>)}</select></label><label>Team-specific question<textarea value={teamQuestion} onChange={e=>setTeamQuestion(e.target.value)} placeholder="Write the question for this team…"/></label><label className="private-extension-field">Confidential case extension — visible only to this team<textarea value={teamCaseExtension} onChange={e=>setTeamCaseExtension(e.target.value)} placeholder="Add private evidence or context for the selected team…"/></label></div>{teamExtensionLoading&&<div className="submission-message">Loading the selected team’s confidential extension…</div>}{teamExtensionLoadError&&<div className="submission-message">{teamExtensionLoadError}</div>}<button className="primary" onClick={assignTeamQuestion} disabled={teamExtensionLoading||Boolean(teamExtensionLoadError)}>Assign question and extension <Send size={15}/></button>{teamQuestionMessage&&<div className="submission-message">{teamQuestionMessage}</div>}<div className="assigned-question-list">{state.teams.map(team=>{const assigned=state.teamQuestions.find(item=>item.team_code===team.code)?.question||'Question pending assignment.';return <div key={team.code}><span>{team.code}</span><strong>{team.name}</strong><p>{assigned}</p></div>})}</div></section>
    </div>}
    {tab==='Teams'&&<div className="content-grid">
      <section className="panel">
        <div className="panel-heading"><div><span className="tiny-label">TEAM ALLOCATION</span><h3>Registered teams</h3></div><button className="reset-button" onClick={()=>resetScope('teams','all teams')}><RotateCcw size={13}/>Reset teams</button></div>
        {state.teams.map(t=><div className="monitor-row" key={t.code}><div className="team-badge">{t.code}</div><div><strong>{t.name}</strong><span>{t.department}</span></div><button className="remove-team" title={`Remove ${t.name}`} onClick={()=>removeTeam(t)}><X size={14}/> Remove</button></div>)}
      </section>
      <section className="panel form-panel">
        <div className="panel-heading"><div><span className="tiny-label">ADD TEAM</span><h3>New allocation</h3></div></div>
        <div className="form-grid"><label>Code<input value={teamCode} onChange={e=>setTeamCode(e.target.value)} placeholder="E"/></label><label>Name<input value={teamName} onChange={e=>setTeamName(e.target.value)} placeholder="Team E"/></label></div>
        <label>Department<input value={department} onChange={e=>setDepartment(e.target.value)} placeholder="Special Operations"/></label>
        {teamMessage&&<div className="notice">{teamMessage}</div>}
        {issuedTeamCredential&&<div className="notice" role="status">One-time password for <strong>{issuedTeamCredential.username}</strong>: <code>{issuedTeamCredential.password}</code>. Save it now; it cannot be viewed again.</div>}
        <button className="primary" onClick={addTeam}>Add team <Users size={15}/></button>
      </section>
    </div>}
    {tab==='Data Vault'&&<div className="content-grid"><section className="panel form-panel"><div className="panel-heading"><div><span className="tiny-label">VAULT ITEM</span><h3>Add restricted evidence</h3></div></div><label>Title<input value={vaultTitle} onChange={e=>setVaultTitle(e.target.value)}/></label><label>Information detail<textarea value={vaultDetail} onChange={e=>setVaultDetail(e.target.value)}/></label><div className="form-grid"><label>Cost<input type="number" value={vaultCost} onChange={e=>setVaultCost(Number(e.target.value))}/></label><label>Department<select value={vaultDepartment} onChange={e=>setVaultDepartment(e.target.value)}><option>General</option><option>Cybersecurity</option><option>Operations</option></select></label></div><button className="primary" onClick={()=>post('/api/vault',{title:vaultTitle,detail:vaultDetail,cost:vaultCost,reliability:'UNVERIFIED',department:vaultDepartment})}>Publish vault item <Archive size={15}/></button></section><section className="panel"><div className="panel-heading"><div><span className="tiny-label">CATALOGUE</span><h3>Current items</h3></div><button className="reset-button" onClick={()=>resetScope('vault','the Data Vault')}><RotateCcw size={13}/>Reset vault</button></div><div className="catalogue">{state.vault.map(v=><div key={v.id}><Database size={14}/><strong>{v.title}</strong><span>{v.cost} cr</span></div>)}</div></section></div>}
    {tab==='Results'&&<div className="content-grid results-grid"><section className="panel"><div className="panel-heading"><div><span className="tiny-label">TEAM RESULTS</span><h3>Final judging board</h3></div></div><div className="results-list">{[...state.teams].sort((a,b)=>getTeamResult(state,b.code).average-getTeamResult(state,a.code).average).map(team=>{const result=getTeamResult(state,team.code);const judges=getTeamJudgeResults(state,team.code);return <details className="result-row" key={team.code}><summary className="result-row-summary"><div className="team-badge">{team.code}</div><div className="result-team"><strong>{team.name}</strong><span>{result.submission?formatSubmissionTime(result.submission.submitted_at):'Not submitted'} · {team.credits} credits left · {result.judgeCount} judges</span></div><div className="result-scores"><b>{result.average ? result.average.toFixed(2) : '—'}</b><span>average / 5</span></div><div className="criterion-result-list">{state.judgingCriteria.map(criterion=>{const score=result.scores.find(item=>item.criterion_id===criterion.id);return <span key={criterion.id}>{criterion.title}: <strong>{score?.judgeCount ? `${score.score.toFixed(2)}/5 · ${score.judgeCount} judges` : '—'}</strong></span>})}</div><span className="result-expand-label">Details</span></summary><div className="result-details"><section className="result-submission"><h4>Team submission</h4>{result.submission?<><p><strong>Decision</strong>{result.submission.decision||'No decision submitted.'}</p><p><strong>Supporting evidence</strong>{result.submission.evidence||'No evidence submitted.'}</p><p><strong>Risk assessment</strong>{result.submission.risks||'No risk assessment submitted.'}</p><span className="result-submitted-at">Submitted {formatSubmissionTime(result.submission.submitted_at)}</span></>:<p>No submission has been made by this team.</p>}</section><section className="result-judge-breakdown"><h4>Scores by judge</h4>{judges.length?<div className="result-score-table-wrap"><table className="result-score-table"><thead><tr><th scope="col">Judge</th>{state.judgingCriteria.map(criterion=><th scope="col" key={criterion.id}>{criterion.title}</th>)}<th scope="col">Total</th></tr></thead><tbody>{judges.map(judge=>{const scored=judge.scores.filter(item=>item.score!==undefined);const total=scored.reduce((sum,item)=>sum+(item.score??0),0);return <tr key={judge.username}><th scope="row">{judge.displayName}</th>{judge.scores.map(score=><td key={score.criterion_id}>{score.score===undefined?'—':`${score.score} / 5`}</td>)}<td>{state.judgingCriteria.length?`${total} / ${state.judgingCriteria.length*5}`:'—'}</td></tr>})}</tbody></table></div>:<p>No judge scores have been submitted yet.</p>}</section></div></details>})}</div></section></div>}
  </>
}

function JudgeDashboard({state,judgeUsername,post}:{state:State;judgeUsername:string;post:Post}) {
  const [selected,setSelected]=useState(state.submissions[0]?.team_code||state.teams[0]?.code||'')
  const [scoreMessage,setScoreMessage] = useState('')
  const [scores,setScores] = useState<Record<number,number>>({})
  const [savingScores,setSavingScores] = useState(false)
  const submission = state.submissions.find(s=>s.team_code===selected)
  const team = state.teams.find(t=>t.code===selected)
  const savedScoreKey=state.teamScores
    .filter(item=>item.team_code===selected&&item.judged_by===judgeUsername)
    .map(item=>`${item.criterion_id}:${item.score}`)
    .sort()
    .join('|')

  useEffect(() => {
    const nextScores:Record<number,number> = {}
    state.teamScores.filter(item=>item.team_code===selected&&item.judged_by===judgeUsername).forEach(item=>{nextScores[item.criterion_id]=item.score})
    setScores(nextScores)
    setScoreMessage('')
  },[selected,savedScoreKey,judgeUsername])

  const saveScores=async()=>{
    if(!selected || !submission) { setScoreMessage('A submission is required before scoring'); return }
    const activeCriteria=state.judgingCriteria
    if(activeCriteria.some(criterion=>!scores[criterion.id])) { setScoreMessage('Give every criterion a score from 1 to 5'); return }
    setSavingScores(true)
    try {
      await post('/api/team-scores',{teamCode:selected,scores:activeCriteria.map(criterion=>({criterionId:criterion.id,score:scores[criterion.id]}))})
      setScoreMessage('All scores saved')
    } catch(error:any) { setScoreMessage(error.message) }
    finally { setSavingScores(false) }
  }

  return <div className="dashboard">
    <div className="judge-heading"><div><span className="tiny-label">SCORING ROOM · {judgeUsername}</span><h3>Team evaluations</h3></div><span className="status-pill live"><span></span>{state.submissions.length} received</span></div>
    <div className="content-grid judge-grid">
      <section className="panel team-list"><div className="panel-heading"><div><span className="tiny-label">PARTICIPANTS</span><h3>All teams</h3></div></div>{state.teams.map(t=><button className={selected===t.code?'judge-team active':'judge-team'} onClick={()=>setSelected(t.code)} key={t.code}><div className="team-badge">{t.code}</div><div><strong>{t.name}</strong><span>{t.department}</span></div><strong className="row-credit"><Coins size={13}/>{t.credits} left</strong><ChevronRight size={15}/></button>)}</section>
      <section className="panel judge-evaluation"><div className="panel-heading"><div><span className="tiny-label">{team?.name||'Team'} · {team?.credits ?? 0} credits remaining</span><h3>Boardroom submission</h3></div>{submission&&<span className="lock-label"><CheckCircle2 size={13}/> RECEIVED</span>}</div>
        {submission?<>
          <div className="submission-timestamp"><Clock3 size={14}/><span>Submitted</span><strong>{formatSubmissionTime(submission.submitted_at)}</strong></div>
          <article><span>Recommended action</span><p>{submission.decision||'No decision text submitted.'}</p></article>
          <article><span>Supporting evidence</span><p>{submission.evidence||'No evidence submitted.'}</p></article>
          <article><span>Risk assessment</span><p>{submission.risks||'No risk assessment submitted.'}</p></article>
          <div className="judge-criteria"><span className="tiny-label">MARKING CRITERIA · 1 TO 5</span>{state.judgingCriteria.map(criterion=><div className="judge-criterion" key={criterion.id}><div><strong>{criterion.title}</strong>{criterion.description&&<p>{criterion.description}</p>}</div><div className="criterion-score-buttons">{[1,2,3,4,5].map(n=><button className={scores[criterion.id]===n?'selected':''} onClick={()=>setScores(current=>({...current,[criterion.id]:n}))} key={n}>{n}</button>)}</div></div>)}</div>
          <button className="primary" onClick={saveScores} disabled={savingScores}>{savingScores?'Saving scores…':'Save all scores'} <Check size={15}/></button>{scoreMessage&&<div className="submission-message">{scoreMessage}</div>}
        </>:<div className="empty-state"><FileText size={28}/><h3>No submission yet</h3><p>{team ? `${team.name} has not submitted a final decision.` : 'This team has not submitted a final decision.'}</p></div>}
      </section>
    </div>
  </div>
}

function formatSubmissionTime(value?:string) {
  if (!value) return 'Not submitted'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString([], { dateStyle:'medium', timeStyle:'short' })
}

function getTeamResult(state:State, teamCode:string) {
  const submission = state.submissions.find(item=>item.team_code===teamCode)
  const judgeScores = state.teamScores.filter(item=>item.team_code===teamCode)
  const scores = state.judgingCriteria.map(criterion=>{
    const criterionScores=judgeScores.filter(item=>item.criterion_id===criterion.id)
    const score=criterionScores.length ? criterionScores.reduce((sum,item)=>sum+item.score,0)/criterionScores.length : 0
    return {criterion_id:criterion.id,score,judgeCount:criterionScores.length}
  })
  const scoredCriteria=scores.filter(item=>item.judgeCount>0)
  const total=scores.reduce((sum,item)=>sum+item.score,0)
  const average=scoredCriteria.length ? scoredCriteria.reduce((sum,item)=>sum+item.score,0)/scoredCriteria.length : 0
  const judgeCount=new Set(judgeScores.map(item=>item.judged_by)).size
  return { submission, scores, total, average, judgeCount }
}

function getTeamJudgeResults(state:State, teamCode:string) {
  const teamScores=state.teamScores.filter(item=>item.team_code===teamCode)
  const judgeUsernames=Array.from(new Set(teamScores.map(item=>item.judged_by)))
  return judgeUsernames.map(username=>({
    username,
    displayName:state.users.find(user=>user.username===username)?.display_name||username,
    scores:state.judgingCriteria.map(criterion=>({
      criterion_id:criterion.id,
      score:teamScores.find(item=>item.judged_by===username&&item.criterion_id===criterion.id)?.score
    }))
  }))
}

export default App
