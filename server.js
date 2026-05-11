import express from 'express'
import cors from 'cors'
import Anthropic from '@anthropic-ai/sdk'
import { createClient } from '@supabase/supabase-js'
import { config } from 'dotenv'

config()

const app = express()
app.use(cors())
app.use(express.json())

// ── Supabase setup ──────────────────────────────────────────────────────────
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY
)

// ── Anthropic setup ─────────────────────────────────────────────────────────
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

// ── Database Schema (give Claude context) ──────────────────────────────────
const DB_SCHEMA = `
You have access to a PostgreSQL database with these tables:

TABLE: products
  - id          INTEGER PRIMARY KEY
  - name        VARCHAR(100)   -- product name e.g. 'Laptop', 'Phone'
  - category    VARCHAR(50)    -- e.g. 'Electronics', 'Furniture', 'Stationery', 'Kitchen'
  - price       DECIMAL(10,2)  -- price in USD
  - stock       INTEGER        -- units in stock

TABLE: orders
  - id            INTEGER PRIMARY KEY
  - product_id    INTEGER REFERENCES products(id)
  - quantity      INTEGER
  - order_date    DATE
  - customer_name VARCHAR(100)

Sample data:
products: Laptop(Electronics,$999,50), Phone(Electronics,$499,100), Desk Chair(Furniture,$199,30), Notebook(Stationery,$4.99,500), Headphones(Electronics,$79,75), Monitor(Electronics,$349,40), Keyboard(Electronics,$89,60), Coffee Mug(Kitchen,$14,200)
orders: Alice ordered Laptop×2 on 2024-01-10, Bob ordered Phone×5 on 2024-01-11, Charlie ordered Desk Chair×1, Alice ordered Laptop×1, Eve ordered Headphones×3, Alice ordered Phone×1
`

// ── /api/generate-sql endpoint ─────────────────────────────────────────────
app.post('/api/generate-sql', async (req, res) => {
  const { question } = req.body
  if (!question?.trim()) {
    return res.status(400).json({ error: 'Question is required' })
  }

  try {
    // Step 1: Ask Claude to generate SQL
    const message = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 1000,
      system: `You are an expert SQL query generator. 
${DB_SCHEMA}

Rules:
1. Return ONLY valid PostgreSQL SQL — no markdown, no backticks, no explanation
2. Use proper JOINs when querying across tables
3. Use LIMIT when showing "top N" results
4. For categories, use ILIKE for case-insensitive matching
5. Always return a complete, runnable SQL query`,
      messages: [
        {
          role: 'user',
          content: `Convert this natural language question to a PostgreSQL SQL query:\n\n"${question}"`
        }
      ]
    })

    const sql = message.content[0].text.trim()

    // Step 2: Execute the SQL via Supabase RPC or client queries
    let queryResult
    try {
      queryResult = await executeQueryOnSupabase(sql)
    } catch (dbError) {
      return res.json({
        success: false,
        question,
        sql,
        error: `Database error: ${dbError.message}`,
        ai_model: 'Claude Sonnet (claude-sonnet-4-20250514)'
      })
    }

    res.json({
      success: true,
      question,
      sql,
      columns: queryResult.length > 0 ? Object.keys(queryResult[0]) : [],
      results: queryResult,
      count: queryResult.length,
      ai_model: 'Claude Sonnet (claude-sonnet-4-20250514)'
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── Smart Supabase query executor ──────────────────────────────────────────
async function executeQueryOnSupabase(sql) {
  const lower = sql.toLowerCase().trim()

  // JOIN queries — fetch both tables, join in JS
  if (lower.includes('join')) {
    const { data: products, error: pe } = await supabase.from('products').select('*')
    const { data: orders, error: oe } = await supabase.from('orders').select('*')
    if (pe) throw new Error(pe.message)
    if (oe) throw new Error(oe.message)

    // Revenue GROUP BY
    if (lower.includes('revenue') || (lower.includes('sum') && lower.includes('price'))) {
      const grouped = {}
      orders.forEach(o => {
        const p = products.find(p => p.id === o.product_id) || {}
        grouped[p.name] = (grouped[p.name] || 0) + (o.quantity * p.price)
      })
      return Object.entries(grouped)
        .map(([name, revenue]) => ({ name, revenue: parseFloat(revenue.toFixed(2)) }))
        .sort((a, b) => b.revenue - a.revenue)
    }

    // SUM quantity GROUP BY product
    if (lower.includes('sum') && lower.includes('quantity')) {
      const grouped = {}
      orders.forEach(o => {
        const p = products.find(p => p.id === o.product_id) || {}
        grouped[p.name] = (grouped[p.name] || 0) + o.quantity
      })
      return Object.entries(grouped)
        .map(([name, total_quantity]) => ({ name, total_quantity }))
        .sort((a, b) => b.total_quantity - a.total_quantity)
    }

    // COUNT orders GROUP BY customer
    if (lower.includes('count') && (lower.includes('customer') || lower.includes('group by customer'))) {
      const grouped = {}
      orders.forEach(o => {
        grouped[o.customer_name] = (grouped[o.customer_name] || 0) + 1
      })
      let result = Object.entries(grouped)
        .map(([customer_name, order_count]) => ({ customer_name, order_count }))
        .sort((a, b) => b.order_count - a.order_count)
      const lim = sql.match(/LIMIT\s+(\d+)/i)
      if (lim) result = result.slice(0, parseInt(lim[1]))
      return result
    }

    // Plain JOIN orders + products
    let rows = orders.map(o => {
      const p = products.find(p => p.id === o.product_id) || {}
      return {
        order_id: o.id,
        customer_name: o.customer_name,
        product_name: p.name,
        category: p.category,
        price: p.price,
        quantity: o.quantity,
        order_date: o.order_date
      }
    })
    // Apply ORDER BY
    if (lower.includes('order by o.order_date desc') || lower.includes('order by order_date desc')) {
      rows.sort((a, b) => new Date(b.order_date) - new Date(a.order_date))
    }
    const lim = sql.match(/LIMIT\s+(\d+)/i)
    if (lim) rows = rows.slice(0, parseInt(lim[1]))
    return rows
  }

  // COUNT(*)
  if (lower.includes('count(*)')) {
    if (lower.includes('from orders')) {
      const { count } = await supabase.from('orders').select('*', { count: 'exact', head: true })
      return [{ total_orders: count }]
    }
    if (lower.includes('from products')) {
      const { count } = await supabase.from('products').select('*', { count: 'exact', head: true })
      return [{ total_products: count }]
    }
  }

  // FROM orders (no join)
  if (lower.startsWith('select') && lower.includes('from orders') && !lower.includes('join')) {
    const { data, error } = await supabase.from('orders').select('*')
    if (error) throw new Error(error.message)
    return data
  }

  // FROM products — build Supabase query from SQL
  let query = supabase.from('products').select('*')

  // WHERE category ILIKE
  const catMatch = sql.match(/WHERE\s+(?:LOWER\(category\)\s*=\s*'([^']+)'|category\s+ILIKE\s+'%?([^'%]+)%?')/i)
  if (catMatch) {
    const cat = catMatch[1] || catMatch[2]
    query = supabase.from('products').select('*').ilike('category', `%${cat}%`)
  }

  // WHERE price >/<
  const priceGt = sql.match(/WHERE\s+price\s*>\s*(\d+(?:\.\d+)?)/i)
  if (priceGt) query = supabase.from('products').select('*').gt('price', priceGt[1])
  const priceLt = sql.match(/WHERE\s+price\s*<\s*(\d+(?:\.\d+)?)/i)
  if (priceLt) query = supabase.from('products').select('*').lt('price', priceLt[1])

  // WHERE stock >/<
  const stockGt = sql.match(/WHERE\s+stock\s*>\s*(\d+)/i)
  if (stockGt) query = supabase.from('products').select('*').gt('stock', stockGt[1])
  const stockLt = sql.match(/WHERE\s+stock\s*<\s*(\d+)/i)
  if (stockLt) query = supabase.from('products').select('*').lt('stock', stockLt[1])

  // ORDER BY
  if (lower.includes('order by price desc')) query = query.order('price', { ascending: false })
  else if (lower.includes('order by price asc')) query = query.order('price', { ascending: true })
  else if (lower.includes('order by stock asc')) query = query.order('stock', { ascending: true })
  else if (lower.includes('order by stock desc')) query = query.order('stock', { ascending: false })
  else if (lower.includes('order by name')) query = query.order('name', { ascending: true })

  // LIMIT
  const limMatch = sql.match(/LIMIT\s+(\d+)/i)
  if (limMatch) query = query.limit(parseInt(limMatch[1]))

  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data || []
}

// ── Health check ────────────────────────────────────────────────────────────
app.get('/api/health', (_, res) => res.json({ status: 'ok', model: 'Claude Sonnet' }))

const PORT = process.env.PORT || 3001
app.listen(PORT, () => console.log(`✅ Backend running on http://localhost:${PORT}`))
