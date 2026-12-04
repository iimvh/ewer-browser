function centre() {
  (this.nodeType===Node.TEXT_NODE?this.parentElement:this)?.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
}
