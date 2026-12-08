// The scheduled blog agent checks the exact content chosen in Daniel Experience with the same gates as a stored draft.
export async function checkPendingDanielRewrite(env,{postFingerprint,storedDraftChecker,assertSql}) {
  const db=env.DB;
  const row=await db.prepare(`SELECT r.id,r.work_item_id,r.post_id,r.result_hash,w.version
    FROM content_daniel_rewrites r JOIN content_work_items w ON w.id=r.work_item_id
    WHERE r.qc_status='pending' AND w.stage='AUTOMATED_QC' AND w.id_post_id=r.post_id AND w.id_content_hash=r.result_hash
      AND w.last_request_id='rewrite:'||r.id||':qc'
      AND (r.last_qc_attempt IS NULL OR r.last_qc_attempt<datetime('now','-4 minutes'))
    ORDER BY r.last_qc_attempt,r.applied_at LIMIT 1`).first();
  if(!row)return;
  const claim=await db.prepare(`UPDATE content_daniel_rewrites SET last_qc_attempt=datetime('now') WHERE id=? AND qc_status='pending'
    AND (last_qc_attempt IS NULL OR last_qc_attempt<datetime('now','-4 minutes'))`).bind(row.id).run();
  if(!claim.meta.changes)return;
  const [item,post]=await Promise.all([db.prepare('SELECT * FROM content_work_items WHERE id=?').bind(row.work_item_id).first(),
    db.prepare('SELECT * FROM posts WHERE id=?').bind(row.post_id).first()]);
  if(!post || post.is_published || item?.stage!=='AUTOMATED_QC' || item.version!==row.version)return;
  let result;
  if(await postFingerprint(post)!==row.result_hash) {
    result={pass:false,failures:[{message:'Isi draf berubah setelah pratinjau Daniel dipilih.'}]};
  } else {
    try {const {check}=await storedDraftChecker(env,item,post);result=await check(post);}
    catch(e) {
      if(!/RECHECK_PILLAR_REQUIRED|RECHECK_STORED_DATE_INVALID/.test(e.message))throw e;
      result={pass:false,failures:[{message:e.message}]};
    }
  }
  const state=result.pass?'pass':'fail',reason=result.pass?'Versi Daniel Experience lulus QC.':result.failures.map(f=>f.message).join('; ');
  const evidence=JSON.stringify(['daniel_rewrite:'+row.id,'posts:'+post.id]);
  await db.batch([
    assertSql(db,`EXISTS(SELECT 1 FROM content_work_items WHERE id=? AND stage='AUTOMATED_QC' AND version=? AND id_content_hash=? AND last_request_id=?)
      AND EXISTS(SELECT 1 FROM content_daniel_rewrites WHERE id=? AND qc_status='pending')`,
      [item.id,row.version,row.result_hash,'rewrite:'+row.id+':qc',row.id]),
    assertSql(db,`EXISTS(SELECT 1 FROM posts WHERE id=? AND is_published=0 AND language IS ? AND title IS ? AND description IS ? AND content IS ?
      AND faq IS ? AND howto_steps IS ? AND hero_alt IS ? AND hero_image IS ? AND slug IS ? AND pillar_id IS ? AND pub_date IS ?)`,
      [post.id,post.language,post.title,post.description,post.content,post.faq,post.howto_steps,post.hero_alt,post.hero_image,post.slug,post.pillar_id,post.pub_date]),
    db.prepare(`INSERT INTO content_gate_results(work_item_id,gate_key,result,reason,artifact_hash,evidence_json,actor_type,actor_id,validator_version)
      VALUES(?,'automated_qc',?,?,?,?,'service','blog-agent','stored-draft-daniel-v1')`)
      .bind(item.id,state,reason,row.result_hash,JSON.stringify({rewrite:row.id,failures:result.failures})),
    db.prepare(`UPDATE content_work_items SET stage=?,resume_stage=?,version=version+1,last_action=?,last_actor_type='service',last_actor_id='blog-agent',
      last_reason=?,last_evidence_refs=?,last_request_id=?,blocker_code=?,blocker_reason=?,updated_at=datetime('now') WHERE id=?`)
      .bind(result.pass?'HERALD_REVIEW':'BLOCKED',result.pass?null:'AUTOMATED_QC',result.pass?'request_herald_review':'block',reason,evidence,
        'rewrite:'+row.id+':result',result.pass?null:'BLOG_AGENT_GATE_FAILED',result.pass?null:reason,item.id),
    db.prepare('UPDATE content_daniel_rewrites SET qc_status=? WHERE id=?').bind(state,row.id)
  ]);
  return state;
}
