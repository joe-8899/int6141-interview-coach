## 在线练习（无需登录）

[打开在线面试](https://joe-8899.github.io/int6141-interview-coach/practice/) · [项目展示与下载](https://joe-8899.github.io/int6141-interview-coach/)

在线版已由维护者配置DeepSeek，访客无需填写密钥。全站每天100次AI调用，北京时间零点重置。确认匿名文字后才发送；临时练习会话两小时过期，主动保存的复盘留在当前浏览器，支持导出和删除。原本机版仍可下载。在线后端源码见 `online/`。

---

# 循证面试：证据驱动的AI面试教练

项目展示：https://joe-8899.github.io/int6141-interview-coach/

展示页不调用AI。完整训练在本机运行，使用自己的DeepSeek API密钥。源码对应INT6141应用项目；没有参与者实验或已验证的学习效果。

## 本机启动

1. 安装Node.js 22及以上、Python 3，Python环境需pypdf与python-docx。
2. 下载源码后进入app目录，运行npm start。Mac可双击启动面试教练.command。
3. 默认解析器为原开发环境的bundled Python；其他电脑设置RESUME_PYTHON指向具备这两个库的Python。
4. 浏览器打开http://127.0.0.1:8789，在设置中填写自己的DeepSeek密钥并测试。密钥仅驻留服务端内存。
5. 预览匿名材料并确认后开始；主动保存记录才写入本机.data目录。不要上传个人记录或密钥到GitHub。

安装所需库的示例：在独立虚拟环境运行 python -m pip install pypdf python-docx。不会自动安装到系统Python。

## 范围与限制

四种主面试、七种专项；PDF/DOCX/TXT与粘贴；规划确认、连续追问、九维反馈、原文受限示范、重答、新题、复盘和本机知识库。语音依赖浏览器，扫描PDF没有OCR；AI评分未经信效度验证。材料一致性不证明现实真实性。公开截图全部为明确标注的虚构开发演示，非作者真实求职经历。

## 参考与实现

参考小红书https://xhslink.com/o/EldcSf6lNX 的可见功能，及MockMate、InterviewOS的公开设计；没有复制其身份、经历、源代码或效果数据。研究参考包括Conversate（https://arxiv.org/abs/2410.05570）。原参考系统未由本项目独立运行测评。
