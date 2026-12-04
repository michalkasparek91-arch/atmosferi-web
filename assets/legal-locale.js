/* Keep the legal link and form note aligned with the actual UI language. */
(function(){
 var copy={"en":{"operator":"Website operator","reg":"Czech business ID (IČO)","country":"Czech Republic","title":"Privacy policy","form":"Information about how your enquiry is processed:"},"cs":{"operator":"Provozovatel webu","reg":"IČO","country":"Česká republika","title":"Ochrana osobních údajů","form":"Informace o zpracování údajů z poptávky:"},"de":{"operator":"Websitebetreiber","reg":"Tschechische Unternehmens-ID (IČO)","country":"Tschechische Republik","title":"Datenschutzerklärung","form":"Informationen zur Verarbeitung Ihrer Anfrage:"},"fr":{"operator":"Éditeur du site","reg":"Identifiant d'entreprise tchèque (IČO)","country":"République tchèque","title":"Politique de confidentialité","form":"Informations sur le traitement de votre demande :"},"nb":{"operator":"Nettstedets ansvarlige","reg":"Tsjekkisk organisasjons-ID (IČO)","country":"Tsjekkia","title":"Personvernerklæring","form":"Informasjon om behandling av forespørselen din:"}};
 var root=document.documentElement;
 function sync(){
  var lang=Object.prototype.hasOwnProperty.call(copy,root.lang)?root.lang:'en', t=copy[lang];
  document.querySelectorAll('[data-legal-link]').forEach(function(a){a.href='/privacy'+(lang==='en'?'':'-'+lang)+'.html';a.textContent=t.title;});
  document.querySelectorAll('[data-legal-form-label]').forEach(function(s){s.textContent=t.form;});
  document.querySelectorAll('[data-legal-identity]').forEach(function(s){
   var strong=document.createElement('strong');strong.textContent=t.operator+':';
   var a=document.createElement('a');a.href='mailto:info@atmosferi.com';a.textContent='info@atmosferi.com';
   s.replaceChildren(strong,document.createTextNode(' Ing. arch. Michal Kašpárek · Heřmanická 2041, 735 32 Rychvald, '+t.country+' · '+t.reg+': 20645899 · '),a);
  });
 }
 sync(); new MutationObserver(sync).observe(root,{attributes:true,attributeFilter:['lang']});
})();
