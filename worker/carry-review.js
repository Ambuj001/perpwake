// Optional operator-funded review of a completed shadow observation.
export async function reviewCarry(settlement, transport=fetch){
  const key=process.env.AWS_BEARER_TOKEN_BEDROCK;
  if(!key)return null;
  const summary=settlement.results.map(({sizeHBAR,long,short,estimatedNet})=>({sizeHBAR,long,short,estimatedNet}));
  const endpoint="https://bedrock-runtime.ap-south-1.amazonaws.com/model/global.amazon.ergo-1.0/converse";
  const response=await transport(endpoint,{method:"POST",redirect:"error",signal:AbortSignal.timeout(8000),
    headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},
    body:JSON.stringify({messages:[{role:"user",content:[{text:"Summarize this completed HBAR shadow settlement in two sentences. Values are modeled USD with prefunded margin. Mention uncertainty. "+JSON.stringify(summary)}]}],inferenceConfig:{maxTokens:140}})});
  if(!response.ok)throw Error("Bedrock review HTTP "+response.status);
  const result=await response.json();
  const text=result.output?.message?.content?.map(block=>block.text||"").join("").trim();
  if(!text)throw Error("Empty Bedrock review");
  return text.slice(0,1200);
}
