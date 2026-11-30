/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");
const loader = require("./community-loader.cjs");

test("real isolated MongoDB: 500/501/650 comments, both orders, context, identities and notifications", { timeout: 180000 }, async () => {
 const mongo = await MongoMemoryServer.create({ binary: { version: "7.0.24", downloadDir: require("node:path").join(__dirname, "../node_modules/.cache/mongodb-binaries") }, instance: { ip: "127.0.0.1" } });
 const owner = new mongoose.Types.ObjectId(), author = new mongoose.Types.ObjectId(), other = new mongoose.Types.ObjectId();
 const load = loader({ "@/auth": { auth: async () => ({ user: { id: String(author) } }) }, "@/lib/mongodb": { connectToDatabase: async () => mongoose } });
 try {
  await mongoose.connect(mongo.getUri("community_pagination_test"));
  const Post = load("src/models/Post.ts").default, Comment = load("src/models/Comment.ts").default;
  const { Reaction, CommunityNotification } = load("src/models/CommunitySupport.ts");
  const queries = load("src/lib/community.ts");
  for (const count of [500,501,650]) {
   const post = await Post.create({ author: owner, authorNickname: "owner", category: "QUESTION", title: "pagination", content: "test content" });
   const docs = Array.from({length:count}, (_,i) => ({ _id:new mongoose.Types.ObjectId(), post:post._id, author:i%2 ? other : author, authorNickname:"private", content:`row-${i}`, isAnonymous:true, createdAt:new Date(1700000000000 + Math.floor(i/3)), updatedAt:new Date() }));
   docs[50].parentId = docs[0]._id; docs[count-1].parentId = docs[0]._id;
   await Comment.collection.insertMany(docs);
   await Post.updateOne({_id:post._id},{$set:{acceptedCommentId:docs[450]._id}});
   await Reaction.create({user:author,post:post._id,targetType:"COMMENT",targetId:docs[51]._id});
   const names = new Map();
   for (const newest of [false,true]) {
    const seen = new Set();
    for(let page=1; page<=Math.ceil(count/50); page++) {
     const result = await queries.getPostCommentPage(String(post._id),newest,{page});
     assert.equal(result.total,count); assert.equal(result.page,page);
     assert.ok(result.comments.some(c=>c.id===String(docs[450]._id)));
     const base = [...docs].sort((a,b)=> (a.createdAt-b.createdAt || String(a._id).localeCompare(String(b._id))) * (newest?-1:1)).slice((page-1)*50,page*50);
     assert.equal(result.comments.slice(0,base.length).map(c=>c.id).join(),base.map(c=>String(c._id)).join());
     for(const c of result.comments) {
      seen.add(c.id);
      if(c.parentId) assert.ok(result.comments.some(parent=>parent.id===c.parentId));
      if(names.has(c.id)) assert.equal(c.authorNickname,names.get(c.id));
      names.set(c.id,c.authorNickname);
      assert.equal(c.isMine,String(docs.find(d=>String(d._id)===c.id).author)===String(author));
     }
    }
    assert.equal(seen.size,count);
    const target = await queries.getPostCommentPage(String(post._id),newest,{target:String(docs[count-1]._id)});
    assert.ok(target.comments.some(c=>c.id===String(docs[count-1]._id)));
    assert.equal(target.page,newest?1:Math.ceil(count/50));
   }
   const liked = await queries.getPostComments(String(post._id),false,{page:2});
   assert.equal(liked.find(c=>c.id===String(docs[51]._id)).isLiked,true);
   await CommunityNotification.create({recipient:author, actor:owner, post:post._id,comment:docs[count-1]._id,type:"REPLY",eventKey:`reply-${count}`});
   assert.ok((await queries.getCommunityPersonal()).notifications.some(n=>n.href.includes(`?comment=${docs[count-1]._id}#comment-`)));
   await Comment.updateOne({_id:docs[0]._id},{$set:{status:"DELETED"}});
   await Comment.updateOne({_id:docs[51]._id},{$set:{status:"HIDDEN"}});
   await CommunityNotification.create({recipient:author, post:post._id,comment:docs[51]._id,type:"COMMENT",eventKey:`hidden-${count}`});
   assert.equal((await queries.getCommunityPersonal()).notifications.some(n=>n.href.includes(String(docs[51]._id))),false);
   const moderated = await queries.getPostComments(String(post._id),false,{page:2});
   for(const index of [0,51]) {
    const c = moderated.find(c=>c.id===String(docs[index]._id));
    assert.equal(c.deleted,true); assert.equal(c.authorNickname,""); assert.equal(c.isLiked,false); assert.equal(c.likeCount,0); assert.equal(c.canAccept,false); assert.equal(c.content.includes("row-"),false);
   }
   assert.equal(moderated.find(c=>c.id===String(docs[50]._id)).authorNickname,names.get(String(docs[50]._id)));
   assert.equal((await queries.getPostCommentPage(String(post._id),false,{page:99999})).page,Math.ceil(count/50));
   assert.equal((await queries.getPostCommentPage(String(post._id),false,{page:-1})).page,1);
  }
  assert.equal((await queries.getPostCommentPage("invalid")).total,0);
 } finally { await mongoose.disconnect(); await mongo.stop(); }
});
