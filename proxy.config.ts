const config = require("./src/app/global-conf.json");

const proxyConfig = {
    // Skill Lab service (pib-backend skill_lab/, port 8090); must come before the generic /api entry.
    "/api/skill-lab": {
        target:
            config.protocol + config.ip + ":" + (config.portSkillLab ?? "8090"),
        secure: config.secure,
        changeOrigin: config.changeOrigin,
        pathRewrite: {"^/api/skill-lab": ""},
        logLevel: config.logLevel,
    },
    "/api": {
        target: config.protocol + config.ip + ":" + config.portTarget,
        secure: config.secure,
        changeOrigin: config.changeOrigin,
        pathRewrite: config.pathRewrite,
        logLevel: config.logLevel,
    },
};

module.exports = proxyConfig;
