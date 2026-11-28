export default {
  output:"standalone",devIndicators:false,
  async rewrites(){return [{source:"/api/:path*",destination:(process.env.ERP_API_URL ?? "http://127.0.0.1:44181")+"/api/:path*"}];}
};
