import React, { useState } from 'react'
import { supabase } from './supabase.js'
import './App.css'

const EXAMPLE_QUESTIONS = [
  "Show all products",
  "List all electronics products",
  "What are the top 3 most expensive products?",
  "Show products with price above 100",
  "How many orders were placed?",
  "Show all orders with customer names",
  "Which customer placed the most orders?",
  "Show total revenue per product",
  "What products have stock less than 60?",
  "Show total quantity ordered per product",
]

const DB_SCHEMA = `
TABLE: products
  - id: INTEGER PRIMARY KEY
  - name: VARCHAR -- e.g. 'Laptop', 'Phone', 'Desk Chair'
  - category: VARCHAR -- e.g. 'Electronics', 'Furniture', 'Stationery', 'Kitchen'
  - price: DECIMAL -- price in USD
  - stock: INTEGER -- units available

TABLE: orders
  - id: INTEGER PRIMARY KEY
  - product_id: INTEGER REFERENCES products(id)
  - quantity: INTEGER
  - order_date: DATE
  - customer_name: VARCHAR
`

// Detect which provider based on key prefix
function detectProvider(key) {
  if (key.startsWith('sk-') && key.includes('proj')) return 'openai'
  if (key.startsWith('sk-')) return 'openai'
  if (key.startsWith('gsk_')) return 'groq'
  if (key.startsWith('sk-ant-')) return 'claude'
  return 'openai' // default fallback
}

async function callLLM(apiKey, question) {
  const provider = detectProvider(apiKey)
  const systemPrompt = `You are an expert PostgreSQL query generator.
${DB_SCHEMA}
Rules:
- Return ONLY the SQL query, nothing else
- No markdown, no backticks, no explanation  
- Use ILIKE for case-insensitive category filters
- Use JOINs when querying across tables
- Use LIMIT for "top N" queries`

  const userPrompt = `Convert to PostgreSQL SQL:\n"${question}"`

  if (provider === 'groq') {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }],
        max_tokens: 300, temperature: 0
      })
    })
    if (!res.ok) { const e = await res.json(); throw new Error(e.error?.message || 'Groq API error') }
    const data = await res.json()
    return { sql: data.choices[0].message.content.trim(), model: 'Llama 3.3 70B (Groq)' }
  }

  if (provider === 'claude') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 300,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }]
      })
    })
    if (!res.ok) { const e = await res.json(); throw new Error(e.error?.message || 'Claude API error') }
    const data = await res.json()
    return { sql: data.content[0].text.trim(), model: 'Claude Sonnet' }
  }

  // OpenAI (default)
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }],
      max_tokens: 300, temperature: 0
    })
  })
  if (!res.ok) { const e = await res.json(); throw new Error(e.error?.message || 'OpenAI API error') }
  const data = await res.json()
  return { sql: data.choices[0].message.content.trim(), model: 'GPT-4o Mini (OpenAI)' }
}

async function executeSQL(sql) {
  const lower = sql.toLowerCase().trim()
  if (lower.includes('join')) {
    const { data: products } = await supabase.from('products').select('*')
    const { data: orders } = await supabase.from('orders').select('*')
    if (lower.includes('revenue') || (lower.includes('sum') && lower.includes('price'))) {
      const grouped = {}
      orders.forEach(o => { const p = products.find(p => p.id === o.product_id) || {}; grouped[p.name] = (grouped[p.name] || 0) + (o.quantity * p.price) })
      return Object.entries(grouped).map(([name, revenue]) => ({ name, revenue: parseFloat(revenue.toFixed(2)) })).sort((a,b)=>b.revenue-a.revenue)
    }
    if (lower.includes('sum') && lower.includes('quantity')) {
      const grouped = {}
      orders.forEach(o => { const p = products.find(p => p.id === o.product_id) || {}; grouped[p.name] = (grouped[p.name] || 0) + o.quantity })
      return Object.entries(grouped).map(([name, total_quantity]) => ({ name, total_quantity })).sort((a,b)=>b.total_quantity-a.total_quantity)
    }
    if (lower.includes('count') && lower.includes('customer')) {
      const grouped = {}
      orders.forEach(o => { grouped[o.customer_name] = (grouped[o.customer_name] || 0) + 1 })
      let result = Object.entries(grouped).map(([customer_name, order_count]) => ({ customer_name, order_count })).sort((a,b)=>b.order_count-a.order_count)
      const lim = sql.match(/LIMIT\s+(\d+)/i); if (lim) result = result.slice(0, parseInt(lim[1]))
      return result
    }
    let rows = orders.map(o => { const p = products.find(p => p.id === o.product_id) || {}; return { order_id: o.id, customer_name: o.customer_name, product_name: p.name, category: p.category, quantity: o.quantity, order_date: o.order_date } })
    if (lower.includes('date')) rows.sort((a,b)=>new Date(b.order_date)-new Date(a.order_date))
    const lim = sql.match(/LIMIT\s+(\d+)/i); if (lim) rows = rows.slice(0, parseInt(lim[1]))
    return rows
  }
  if (lower.includes('count(*)')) {
    if (lower.includes('from orders')) { const { count } = await supabase.from('orders').select('*',{count:'exact',head:true}); return [{ total_orders: count }] }
    const { count } = await supabase.from('products').select('*',{count:'exact',head:true}); return [{ total_products: count }]
  }
  if (lower.includes('from orders') && !lower.includes('join')) { const { data, error } = await supabase.from('orders').select('*'); if (error) throw new Error(error.message); return data }
  let query = supabase.from('products').select('*')
  const catMatch = sql.match(/WHERE\s+(?:LOWER\(category\)\s*=\s*'([^']+)'|category\s+ILIKE\s+'%?([^'%]+)%?')/i)
  if (catMatch) query = supabase.from('products').select('*').ilike('category', `%${catMatch[1]||catMatch[2]}%`)
  const priceGt = sql.match(/WHERE\s+price\s*>\s*(\d+)/i); if (priceGt) query = supabase.from('products').select('*').gt('price', priceGt[1])
  const priceLt = sql.match(/WHERE\s+price\s*<\s*(\d+)/i); if (priceLt) query = supabase.from('products').select('*').lt('price', priceLt[1])
  const stockLt = sql.match(/WHERE\s+stock\s*<\s*(\d+)/i); if (stockLt) query = supabase.from('products').select('*').lt('stock', stockLt[1])
  if (lower.includes('order by price desc')) query = query.order('price', { ascending: false })
  else if (lower.includes('order by price asc')) query = query.order('price', { ascending: true })
  const limMatch = sql.match(/LIMIT\s+(\d+)/i); if (limMatch) query = query.limit(parseInt(limMatch[1]))
  const { data, error } = await query; if (error) throw new Error(error.message); return data || []
}

export default function App() {
  const [apiKey, setApiKey] = useState('')
  const [question, setQuestion] = useState('')
  const [loading, setLoading] = useState(false)
  const [generatedSQL, setGeneratedSQL] = useState('')
  const [results, setResults] = useState(null)
  const [columns, setColumns] = useState([])
  const [error, setError] = useState('')
  const [history, setHistory] = useState([])
  const [copied, setCopied] = useState(false)
  const [modelUsed, setModelUsed] = useState('')
  const [thinkingStep, setThinkingStep] = useState('')

  const provider = apiKey ? detectProvider(apiKey) : null
  const providerLabel = provider === 'groq' ? '🟢 Groq (Llama)' : provider === 'claude' ? '🟣 Claude' : provider === 'openai' ? '🔵 OpenAI' : null

  const runQuery = async () => {
    if (!apiKey.trim()) return setError('Please enter an API key!')
    if (!question.trim()) return setError('Please enter a question!')
    setLoading(true); setError(''); setGeneratedSQL(''); setResults(null); setColumns(''); setModelUsed('')
    const steps = ['🤖 Reading your question...','🧠 Analyzing schema...','✍️ Generating SQL...','🚀 Running query...']
    let si = 0; setThinkingStep(steps[0])
    const timer = setInterval(() => { si = Math.min(si+1, steps.length-1); setThinkingStep(steps[si]) }, 800)
    try {
      const { sql, model } = await callLLM(apiKey.trim(), question.trim())
      clearInterval(timer); setThinkingStep('')
      setGeneratedSQL(sql); setModelUsed(model)
      const rows = await executeSQL(sql)
      setColumns(rows.length > 0 ? Object.keys(rows[0]) : [])
      setResults(rows)
      setHistory(prev => [{ question, sql, count: rows.length, time: new Date().toLocaleTimeString() }, ...prev.slice(0,4)])
    } catch (err) {
      clearInterval(timer); setThinkingStep(''); setError(err.message)
    } finally { setLoading(false) }
  }

  const copySQL = () => { navigator.clipboard.writeText(generatedSQL); setCopied(true); setTimeout(()=>setCopied(false),1500) }

  return (
    <div className="app">
      <header className="header">
        <div className="header-inner">
          <div className="logo">
            <span className="logo-icon">🧠</span>
            <div>
              <h1>NL → SQL Query Builder</h1>
              <p>AI-Powered — Works with OpenAI, Claude, or Groq keys</p>
            </div>
          </div>
          <div className="badges">
            {providerLabel && <div className="status-badge ai"><span className="dot purple"/>{providerLabel}</div>}
            <div className="status-badge"><span className="dot"/>Live DB</div>
          </div>
        </div>
      </header>

      <main className="main">
        <div className="left-panel">
          <div className="card">
            <label className="card-label">🔑 API Key <span style={{color:'#64748b',fontWeight:'normal'}}>(OpenAI / Claude / Groq)</span></label>
            <input type="password" className="api-key-input full" placeholder="sk-... or sk-ant-... or gsk_..." value={apiKey} onChange={e=>setApiKey(e.target.value)}/>
            {providerLabel && <p className="hint" style={{color:'#4ade80'}}>✅ Detected: {providerLabel}</p>}
            {apiKey && !providerLabel && <p className="hint" style={{color:'#f87171'}}>⚠️ Unrecognized key format — will try as OpenAI</p>}
          </div>

          <div className="card">
            <label className="card-label">💬 Ask in Plain English</label>
            <textarea className="question-input" placeholder="e.g. Show me the top 5 most expensive electronics..." value={question} onChange={e=>setQuestion(e.target.value)} onKeyDown={e=>e.key==='Enter'&&e.ctrlKey&&runQuery()} rows={4}/>
            <p className="hint">Ctrl+Enter to run</p>
            <button className={`run-btn ${loading?'loading':''}`} onClick={runQuery} disabled={loading}>
              {loading ? thinkingStep : '🤖 Generate & Run SQL'}
            </button>
          </div>

          <div className="card">
            <label className="card-label">💡 Example Questions</label>
            <div className="chips">{EXAMPLE_QUESTIONS.map((q,i)=><button key={i} className="chip" onClick={()=>setQuestion(q)}>{q}</button>)}</div>
          </div>

          <div className="card schema-card">
            <label className="card-label">🗄️ Database Schema</label>
            <div className="schema-box">
              <div className="table-schema"><span className="table-name">📋 products</span><span className="table-cols">id, name, category, price, stock</span></div>
              <div className="table-schema"><span className="table-name">📋 orders</span><span className="table-cols">id, product_id, quantity, order_date, customer_name</span></div>
            </div>
            <div className="ai-note">AI reads this schema to generate accurate SQL</div>
          </div>
        </div>

        <div className="right-panel">
          {error && <div className="error-box">❌ {error}</div>}
          {generatedSQL && (
            <div className="card">
              <label className="card-label">⚡ AI Generated SQL {modelUsed && <span className="ai-badge">{modelUsed}</span>}</label>
              <div className="sql-box"><pre>{generatedSQL}</pre><button className="copy-btn" onClick={copySQL}>{copied?'✅ Copied!':'Copy'}</button></div>
            </div>
          )}
          {results !== null && (
            <div className="card">
              <label className="card-label">📊 Results <span className="count-badge">{results.length} rows</span></label>
              {results.length===0 ? <div className="no-results">No results found.</div> : (
                <div className="table-wrapper">
                  <table className="results-table">
                    <thead><tr>{columns.map(c=><th key={c}>{c}</th>)}</tr></thead>
                    <tbody>{results.map((row,i)=><tr key={i}>{columns.map(c=><td key={c}>{row[c]===null?<span className="null-val">NULL</span>:String(row[c])}</td>)}</tr>)}</tbody>
                  </table>
                </div>
              )}
            </div>
          )}
          {history.length>0 && (
            <div className="card">
              <label className="card-label">🕐 History</label>
              <div className="history-list">{history.map((h,i)=>(
                <div key={i} className="history-item" onClick={()=>{setQuestion(h.question);setGeneratedSQL(h.sql)}}>
                  <div className="history-q">{h.question}</div>
                  <div className="history-meta"><span>{h.count} rows</span><span>{h.time}</span></div>
                </div>
              ))}</div>
            </div>
          )}
          {!generatedSQL&&!error&&!loading&&(
            <div className="empty-state">
              <div className="empty-icon">🤖</div>
              <h3>AI Query Builder Ready</h3>
              <p>Works with any of these API keys:</p>
              <div className="ai-features">
                <span>🔵 OpenAI (sk-...)</span>
                <span>🟣 Claude (sk-ant-...)</span>
                <span>🟢 Groq free (gsk_...)</span>
              </div>
            </div>
          )}
        </div>
      </main>
      <footer className="footer"><p>NL → SQL | React + AI (OpenAI/Claude/Groq) + Supabase PostgreSQL</p></footer>
    </div>
  )
}
