export namespace k8sutil {
	
	export class PodInfo {
	    name: string;
	    namespace: string;
	    status: string;
	    containers: string[];
	
	    static createFrom(source: any = {}) {
	        return new PodInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.namespace = source["namespace"];
	        this.status = source["status"];
	        this.containers = source["containers"];
	    }
	}

}

export namespace main {
	
	export class SearchResult {
	    lineNum: number;
	    content: string;
	    before: string;
	    after: string;
	
	    static createFrom(source: any = {}) {
	        return new SearchResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.lineNum = source["lineNum"];
	        this.content = source["content"];
	        this.before = source["before"];
	        this.after = source["after"];
	    }
	}

}

export namespace sshutil {
	
	export class ServerInfo {
	    name: string;
	    ip: string;
	    port: number;
	    user: string;
	    keyFile: string;
	
	    static createFrom(source: any = {}) {
	        return new ServerInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.ip = source["ip"];
	        this.port = source["port"];
	        this.user = source["user"];
	        this.keyFile = source["keyFile"];
	    }
	}

}

