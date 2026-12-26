require("dotenv").config();
const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const morgan = require("morgan");
const Stripe = require("stripe");
const path = require("path");

const app = express();
const db = new Database("store.sqlite");
const PORT = process.env.PORT || 3000;
const STORE = process.env.STORE_NAME || "Mustafa Store";
const CURRENCY = (process.env.CURRENCY || "inr").toLowerCase();
const stripe = process.env.STRIPE_SECRET_KEY?.startsWith("sk_") ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;

db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, is_admin INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS addresses(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT, line1 TEXT, line2 TEXT, city TEXT, state TEXT, postal TEXT, phone TEXT, FOREIGN KEY(user_id) REFERENCES users(id));
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY, slug TEXT UNIQUE, name TEXT, category TEXT, description TEXT, price INTEGER, compare_price INTEGER, image TEXT, stock INTEGER DEFAULT 0, variants TEXT DEFAULT '[]', active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS reviews(id INTEGER PRIMARY KEY, product_id INTEGER, user_name TEXT, rating INTEGER, body TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS coupons(code TEXT PRIMARY KEY, type TEXT, amount INTEGER, min_total INTEGER DEFAULT 0, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, user_id INTEGER, email TEXT, status TEXT DEFAULT 'Pending', payment_status TEXT DEFAULT 'Pending', subtotal INTEGER, shipping INTEGER, tax INTEGER, discount INTEGER DEFAULT 0, total INTEGER, address TEXT, items TEXT, stripe_session TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
`);
const count = db.prepare("SELECT COUNT(*) n FROM products").get().n;
if (!count) {
  const seed = db.prepare("INSERT INTO products(slug,name,category,description,price,compare_price,image,stock,variants) VALUES(?,?,?,?,?,?,?,?,?)");
  [
    ["everyday-backpack","Everyday Backpack","Accessories","A durable everyday backpack with a padded laptop sleeve and water-resistant finish.",249900,299900,"https://images.unsplash.com/photo-1553062407-98eeb64c6a62?w=900",24,'["Black","Olive"]'],
    ["classic-watch","Classic Minimal Watch","Accessories","A clean, versatile watch for workdays and weekends.",189900,229900,"https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=900",15,'["Black","Silver"]'],
    ["wireless-headphones","Wireless Headphones","Electronics","Comfortable over-ear headphones with rich sound and a long-lasting battery.",329900,399900,"https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=900",12,'["Black","White"]'],
    ["cotton-tee","Premium Cotton T-Shirt","Fashion","Soft, breathable cotton with a regular fit. Made for daily wear.",79900,99900,"https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?w=900",40,'["S","M","L","XL"]'],
    ["desk-lamp","Modern Desk Lamp","Home","A compact lamp with a warm glow for focused evenings.",149900,179900,"https://images.unsplash.com/photo-1507473885765-e6ed057f782c?w=900",18,'["White","Black"]'],
    ["steel-bottle","Insulated Steel Bottle","Lifestyle","Double-wall insulated bottle to keep drinks hot or cold.",59900,79900,"https://images.unsplash.com/photo-1602143407151-7111542de6e8?w=900",32,'["500 ml","750 ml"]']
  ].forEach(p => seed.run(...p));
  db.prepare("INSERT OR IGNORE INTO coupons VALUES('WELCOME10','percent',10,50000,1)").run();
}
const adminEmail = (process.env.ADMIN_EMAIL || "admin@mustafa.store").toLowerCase();
if (!db.prepare("SELECT id FROM users WHERE email=?").get(adminEmail)) {
  db.prepare("INSERT INTO users(name,email,password,is_admin) VALUES(?,?,?,1)")
    .run("Mustafa", adminEmail, bcrypt.hashSync(process.env.ADMIN_PASSWORD || "ChangeMe123!", 12));
}

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.use(helmet({ contentSecurityPolicy: false }));
app.use(morgan("dev"));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));
app.use(session({
  store: new SQLiteStore({ db: "sessions.sqlite", dir: "." }),
  secret: process.env.SESSION_SECRET || "dev-only-change-this-secret",
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 7*24*60*60*1000 }
}));
app.use((req,res,next) => {
  res.locals.user = req.session.user || null;
  res.locals.store = STORE; res.locals.currency = CURRENCY;
  res.locals.money = n => new Intl.NumberFormat("en-IN",{style:"currency",currency:CURRENCY.toUpperCase(),maximumFractionDigits:0}).format((n||0)/100);
  res.locals.notice = req.session.notice; delete req.session.notice;
  next();
});
const getCart = req => req.session.cart || (req.session.cart = {});
function cartLines(req) {
  const cart=getCart(req);
  return Object.entries(cart).map(([id,qty]) => {
    const p=db.prepare("SELECT * FROM products WHERE id=? AND active=1").get(id);
    return p ? {...p, qty:Math.min(99,qty), line:p.price*Math.min(99,qty)} : null;
  }).filter(Boolean);
}
function totals(lines, code="") {
  const subtotal=lines.reduce((s,p)=>s+p.line,0);
  let discount=0;
  if(code){const c=db.prepare("SELECT * FROM coupons WHERE code=? AND active=1").get(code.toUpperCase());if(c&&subtotal>=c.min_total)discount=c.type==="percent"?Math.round(subtotal*c.amount/100):c.amount;}
  const shipping=subtotal>=200000||subtotal===0?0:9900;
  const tax=Math.round(Math.max(0,subtotal-discount)*0.05);
  return {subtotal,discount,shipping,tax,total:Math.max(0,subtotal-discount)+shipping+tax};
}
function requireLogin(req,res,next){if(!req.session.user){req.session.notice="Please sign in to continue.";return res.redirect("/login");}next();}
function requireAdmin(req,res,next){if(!req.session.user?.is_admin)return res.status(403).render("message",{title:"Access denied",message:"Admin access is required."});next();}
function page(req,res,view,data={}){res.render(view,{...data,cartCount:cartLines(req).reduce((s,p)=>s+p.qty,0)});}
async function sendOrderEmail(order){ /* TODO: connect SMTP/Resend/Postmark. Never log customer secrets. */ return true; }

app.get("/",(req,res)=>page(req,res,"home",{products:db.prepare("SELECT * FROM products WHERE active=1 ORDER BY id DESC LIMIT 6").all()}));
app.get("/products",(req,res)=>{
  const q=(req.query.q||"").trim(), cat=(req.query.category||"").trim(), sort=req.query.sort||"newest";
  let sql="SELECT * FROM products WHERE active=1", args=[];
  if(q){sql+=" AND (name LIKE ? OR description LIKE ?)";args.push(`%${q}%`,`%${q}%`);}
  if(cat){sql+=" AND category=?";args.push(cat);}
  sql+=sort==="price-low"?" ORDER BY price ASC":sort==="price-high"?" ORDER BY price DESC":" ORDER BY id DESC";
  page(req,res,"products",{products:db.prepare(sql).all(...args),categories:db.prepare("SELECT DISTINCT category FROM products WHERE active=1").all().map(x=>x.category),q,cat,sort});
});
app.get("/product/:slug",(req,res)=>{
  const p=db.prepare("SELECT * FROM products WHERE slug=? AND active=1").get(req.params.slug);
  if(!p)return res.status(404).render("message",{title:"Not found",message:"That product is unavailable."});
  page(req,res,"product",{p,reviews:db.prepare("SELECT * FROM reviews WHERE product_id=? ORDER BY id DESC").all(p.id)});
});
app.post("/product/:id/review",requireLogin,(req,res)=>{
  const rating=Math.max(1,Math.min(5,Number(req.body.rating)||5));
  db.prepare("INSERT INTO reviews(product_id,user_name,rating,body) VALUES(?,?,?,?)").run(req.params.id,req.session.user.name,rating,String(req.body.body||"").slice(0,1000));
  res.redirect("back");
});
app.get("/cart",(req,res)=>page(req,res,"cart",{lines:cartLines(req),totals:totals(cartLines(req),req.session.coupon)}));
app.post("/cart/add",(req,res)=>{
  const p=db.prepare("SELECT * FROM products WHERE id=? AND active=1").get(req.body.product_id);
  if(!p||p.stock<1){req.session.notice="This item is out of stock.";return res.redirect("back");}
  const c=getCart(req);c[p.id]=Math.min(p.stock,(c[p.id]||0)+Math.max(1,Number(req.body.qty)||1));
  req.session.notice="Added to your cart.";res.redirect("/cart");
});
app.post("/cart/update",(req,res)=>{
  const c=getCart(req);for(const [id,qty] of Object.entries(req.body.qty||{})){const p=db.prepare("SELECT stock FROM products WHERE id=?").get(id);if(!p||Number(qty)<=0)delete c[id];else c[id]=Math.min(p.stock,Math.min(99,Number(qty)||1));}
  res.redirect("/cart");
});
app.post("/coupon",(req,res)=>{req.session.coupon=String(req.body.code||"").trim().toUpperCase();req.session.notice="Coupon applied if valid.";res.redirect("/cart");});
app.get("/checkout",requireLogin,(req,res)=>{
  const lines=cartLines(req);if(!lines.length)return res.redirect("/cart");
  page(req,res,"checkout",{lines,totals:totals(lines,req.session.coupon),addresses:db.prepare("SELECT * FROM addresses WHERE user_id=?").all(req.session.user.id)});
});
app.post("/checkout",requireLogin,async(req,res)=>{
  const lines=cartLines(req);if(!lines.length)return res.redirect("/cart");
  for(const p of lines){const current=db.prepare("SELECT stock FROM products WHERE id=?").get(p.id);if(!current||current.stock<p.qty){req.session.notice=`Not enough stock for ${p.name}.`;return res.redirect("/cart");}}
  const address={name:req.body.name,line1:req.body.line1,line2:req.body.line2,city:req.body.city,state:req.body.state,postal:req.body.postal,phone:req.body.phone};
  if(!address.name||!address.line1||!address.city||!address.state||!address.postal||!address.phone){req.session.notice="Please complete all required address fields.";return res.redirect("/checkout");}
  const t=totals(lines,req.session.coupon), email=req.session.user.email;
  const insert=db.prepare("INSERT INTO orders(user_id,email,subtotal,shipping,tax,discount,total,address,items) VALUES(?,?,?,?,?,?,?,?,?)");
  const info=insert.run(req.session.user.id,email,t.subtotal,t.shipping,t.tax,t.discount,t.total,JSON.stringify(address),JSON.stringify(lines.map(p=>({id:p.id,name:p.name,price:p.price,qty:p.qty,image:p.image}))));
  const orderId=info.lastInsertRowid;
  if(stripe){
    try{
      const checkout=await stripe.checkout.sessions.create({
        mode:"payment", customer_email:email,
        line_items:[{price_data:{currency:CURRENCY,product_data:{name:`${STORE} order #${orderId}`},unit_amount:t.total},quantity:1}],
        success_url:`${process.env.BASE_URL||"http://localhost:"+PORT}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url:`${process.env.BASE_URL||"http://localhost:"+PORT}/payment/cancel?order=${orderId}`,
        metadata:{order_id:String(orderId)}
      });
      db.prepare("UPDATE orders SET stripe_session=? WHERE id=?").run(checkout.id,orderId);
      return res.redirect(303,checkout.url);
    }catch(e){console.error("Stripe checkout error:",e.message);db.prepare("UPDATE orders SET status='Payment setup failed' WHERE id=?").run(orderId);req.session.notice="Payment could not be started. Check Stripe test keys and try again.";return res.redirect("/checkout");}
  }
  req.session.notice="Demo order created. Add Stripe test keys in .env to enable hosted test payments.";
  return res.redirect(`/order/${orderId}`);
});
app.get("/payment/success",requireLogin,async(req,res)=>{
  if(!stripe)return res.redirect("/account");
  try{
    const s=await stripe.checkout.sessions.retrieve(req.query.session_id);
    const id=Number(s.metadata.order_id);
    if(s.payment_status==="paid"){
      db.prepare("UPDATE orders SET payment_status='Paid',status='Processing' WHERE id=? AND user_id=?").run(id,req.session.user.id);
      const order=db.prepare("SELECT * FROM orders WHERE id=?").get(id);
      for(const item of JSON.parse(order.items))db.prepare("UPDATE products SET stock=MAX(0,stock-?) WHERE id=?").run(item.qty,item.id);
      await sendOrderEmail(order);
      req.session.cart={};req.session.coupon=null;
      return res.redirect(`/order/${id}`);
    }
  }catch(e){console.error(e.message);}
  res.redirect("/account");
});
app.get("/payment/cancel",requireLogin,(req,res)=>{req.session.notice="Payment was cancelled. Your cart is still available.";res.redirect("/cart");});
app.get("/order/:id",requireLogin,(req,res)=>{
  const o=db.prepare("SELECT * FROM orders WHERE id=? AND user_id=?").get(req.params.id,req.session.user.id);
  if(!o)return res.status(404).render("message",{title:"Order not found",message:"We could not find that order."});
  page(req,res,"order",{o,items:JSON.parse(o.items),address:JSON.parse(o.address)});
});
app.get("/register",(req,res)=>page(req,res,"auth",{mode:"register"}));
app.post("/register",(req,res)=>{
  const {name,email,password}=req.body;
  if(!name||!email||password?.length<8){req.session.notice="Enter your name, a valid email and password (8+ characters).";return res.redirect("/register");}
  try{const info=db.prepare("INSERT INTO users(name,email,password) VALUES(?,?,?)").run(name.trim(),email.toLowerCase().trim(),bcrypt.hashSync(password,12));req.session.user={id:info.lastInsertRowid,name,email:email.toLowerCase(),is_admin:0};res.redirect("/account");}
  catch(e){req.session.notice="That email is already registered.";res.redirect("/register");}
});
app.get("/login",(req,res)=>page(req,res,"auth",{mode:"login"}));
app.post("/login",(req,res)=>{
  const u=db.prepare("SELECT * FROM users WHERE email=?").get(String(req.body.email||"").toLowerCase().trim());
  if(!u||!bcrypt.compareSync(req.body.password||"",u.password)){req.session.notice="Email or password is incorrect.";return res.redirect("/login");}
  req.session.user={id:u.id,name:u.name,email:u.email,is_admin:!!u.is_admin};res.redirect(u.is_admin?"/admin":"/account");
});
app.post("/logout",(req,res)=>req.session.destroy(()=>res.redirect("/")));
app.get("/account",requireLogin,(req,res)=>page(req,res,"account",{orders:db.prepare("SELECT * FROM orders WHERE user_id=? ORDER BY id DESC").all(req.session.user.id),addresses:db.prepare("SELECT * FROM addresses WHERE user_id=?").all(req.session.user.id)}));
app.post("/account/address",requireLogin,(req,res)=>{
  const b=req.body;db.prepare("INSERT INTO addresses(user_id,name,line1,line2,city,state,postal,phone) VALUES(?,?,?,?,?,?,?,?)").run(req.session.user.id,b.name,b.line1,b.line2,b.city,b.state,b.postal,b.phone);res.redirect("/account");
});
app.get("/forgot-password",(req,res)=>page(req,res,"forgot"));
app.post("/forgot-password",(req,res)=>{req.session.notice="If the account exists, password reset instructions would be sent. Configure a transactional email provider and secure expiring reset tokens before launch.";res.redirect("/login");});

app.get("/admin",requireAdmin,(req,res)=>page(req,res,"admin",{products:db.prepare("SELECT * FROM products ORDER BY id DESC").all(),orders:db.prepare("SELECT * FROM orders ORDER BY id DESC LIMIT 30").all(),stats:{products:db.prepare("SELECT COUNT(*) n FROM products").get().n,orders:db.prepare("SELECT COUNT(*) n FROM orders").get().n,revenue:db.prepare("SELECT COALESCE(SUM(total),0) n FROM orders WHERE payment_status='Paid'").get().n}}));
app.get("/admin/product/:id/edit",requireAdmin,(req,res)=>{
  const product=db.prepare("SELECT * FROM products WHERE id=?").get(req.params.id);
  if(!product)return res.status(404).render("message",{title:"Product not found",message:"This product does not exist."});
  page(req,res,"edit-product",{product});
});
app.post("/admin/product",requireAdmin,(req,res)=>{
  const b=req.body, slug=(b.slug||b.name||"item").toLowerCase().trim().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
  if(b.id)db.prepare("UPDATE products SET slug=?,name=?,category=?,description=?,price=?,compare_price=?,image=?,stock=?,variants=?,active=? WHERE id=?").run(slug,b.name,b.category,b.description,Math.round(Number(b.price)*100),Math.round(Number(b.compare_price||0)*100),b.image,Number(b.stock),JSON.stringify(String(b.variants||"").split(",").map(x=>x.trim()).filter(Boolean)),b.active?1:0,b.id);
  else db.prepare("INSERT INTO products(slug,name,category,description,price,compare_price,image,stock,variants) VALUES(?,?,?,?,?,?,?,?,?)").run(slug,b.name,b.category,b.description,Math.round(Number(b.price)*100),Math.round(Number(b.compare_price||0)*100),b.image,Number(b.stock),JSON.stringify(String(b.variants||"").split(",").map(x=>x.trim()).filter(Boolean)));
  res.redirect("/admin");
});
app.post("/admin/product/:id/delete",requireAdmin,(req,res)=>{db.prepare("UPDATE products SET active=0 WHERE id=?").run(req.params.id);res.redirect("/admin");});
app.post("/admin/order/:id",requireAdmin,(req,res)=>{db.prepare("UPDATE orders SET status=? WHERE id=?").run(req.body.status,req.params.id);res.redirect("/admin");});
app.get("/admin/settings",requireAdmin,(req,res)=>page(req,res,"settings"));
app.get("/sitemap.xml",(req,res)=>{const ps=db.prepare("SELECT slug FROM products WHERE active=1").all();res.type("application/xml").send(`<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${process.env.BASE_URL||"http://localhost:"+PORT}/</loc></url>${ps.map(p=>`<url><loc>${process.env.BASE_URL||"http://localhost:"+PORT}/product/${p.slug}</loc></url>`).join("")}</urlset>`);});
app.get("/robots.txt",(req,res)=>res.type("text").send("User-agent: *\nAllow: /\nSitemap: "+(process.env.BASE_URL||"http://localhost:"+PORT)+"/sitemap.xml"));
const content={
 about:["About Mustafa Store","Mustafa Store is an independent online shop. Replace this text with your story, values and contact details."],
 contact:["Contact","Email: hello@example.com · Phone: +91 00000 00000. Replace these placeholders before launch."],
 faq:["FAQ","Orders: You will receive an order confirmation after successful payment. Payments: Secure hosted checkout. Need help? Contact hello@example.com."],
 shipping:["Shipping & Returns","Standard shipping is currently configured as ₹99 below ₹2,000 and free above ₹2,000. Replace with your courier, delivery timelines and return policy."],
 privacy:["Privacy Policy","This starter stores account, address and order details in its database. Replace this placeholder with a legally reviewed policy describing your actual data practices."]
};
for(const [slug,[title,body]] of Object.entries(content))app.get("/"+slug,(req,res)=>page(req,res,"message",{title,message:body}));
app.use((req,res)=>res.status(404).render("message",{title:"Page not found",message:"The page you requested does not exist."}));
app.listen(PORT,()=>console.log(`${STORE} running at http://localhost:${PORT}`));
