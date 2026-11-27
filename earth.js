"use strict";

var canvas;
var gl;
var program;

var pointsArray = [];
var normalsArray = [];
var texCoordsArray = [];
var index = 0;

var numTimesToSubdivide = 6;

var theta = 0.0;
var rotationSpeed = 0.003;
var isRotating = true;

var lightAngle = 0.0;

var earthTexture = null;
var earthTextureReady = false;

var elevationData = null;
var elevationReady = false;

var earthStarted = false;

var modelViewMatrixLoc;
var projectionMatrixLoc;
var normalMatrixLoc;

var ambientProduct = [0.65, 0.65, 0.65, 1.0];
var diffuseProduct = [0.85, 0.85, 0.85, 0.85];
var specularProduct = [0.25, 0.25, 0.25, 1.0];

var materialShininess = 30.0;

var elevationStep = 15;
var latitudeCount = 12;
var longitudeCount = 24;

var va = [0.0, 0.0, -1.0, 1.0];
var vb = [0.0, 0.942809, 0.333333, 1.0];
var vc = [-0.816497, -0.471405, 0.333333, 1.0];
var vd = [0.816497, -0.471405, 0.333333, 1.0];

function normalizeVector(v) {
    var length = Math.sqrt(
        v[0] * v[0] +
        v[1] * v[1] +
        v[2] * v[2]
    );
    return [
        v[0] / length,
        v[1] / length,
        v[2] / length
    ];
}

function getHeight(u, v) {
    if (!elevationReady || !elevationData) {
        return 0.0;
    }

    var latitude = 90.0 - v * 180.0;
    var longitude = u * 360.0 - 180.0;

    var y = (latitude + 87.5) / elevationStep;
    y = Math.max(0, Math.min(latitudeCount - 1, y));

    var x = (longitude + 177.5) / elevationStep;

    x = ((x % longitudeCount) + longitudeCount) % longitudeCount;

    var x0 = Math.floor(x);
    var y0 = Math.floor(y);

    var x1 = (x0 + 1) % longitudeCount;
    var y1 = Math.min(y0 + 1, latitudeCount - 1);

    var fx = x - x0;
    var fy = y - y0;

    var h00 = elevationData[y0 * longitudeCount + x0];
    var h10 = elevationData[y0 * longitudeCount + x1];
    var h01 = elevationData[y1 * longitudeCount + x0];
    var h11 = elevationData[y1 * longitudeCount + x1];

    var h0 = h00 * (1 - fx) + h10 * fx;
    var h1 = h01 * (1 - fx) + h11 * fx;

    var height = h0 * (1 - fy) + h1 * fy;

    return height / 6371000.0 * 4.0;
}

async function loadElevationData() {
    var coordinates = [];

    for (var lat = -87.5; lat <= 87.5; lat += elevationStep) {
        for (var lon = -177.5; lon <= 177.5; lon += elevationStep) {
            coordinates.push({
                latitude: lat,
                longitude: lon
            });
        }
    }
    elevationData = new Float32Array(coordinates.length);

    for (var i = 0; i < coordinates.length; i += 100) {

        var batch = coordinates.slice(i, i + 100);

        var latitudes = batch.map(function(point) {
            return point.latitude;
        }).join(",");

        var longitudes = batch.map(function(point) {
            return point.longitude;
        }).join(",");

        var url =
            "https://api.open-meteo.com/v1/elevation" +
            "?latitude=" + encodeURIComponent(latitudes) +
            "&longitude=" + encodeURIComponent(longitudes);
        var response;
        var retryCount = 0;

        while (retryCount < 5) {

            response = await fetch(url);

            if (response.ok) {
                break;
            }

            if (response.status === 429) {
                retryCount++;
                var waitTime = retryCount * 3000;
                await new Promise(function(resolve) {
                    setTimeout(resolve, waitTime);
                });
            } 
        }
        var result = await response.json();

        for (var j = 0; j < batch.length; j++) {
            elevationData[i + j] = result.elevation[j];
        }

        await new Promise(function(resolve) {
            setTimeout(resolve, 1000);
        });
    }
    elevationReady = true;
}

function getTexCoord(point) {
    var u = 0.5 + Math.atan2(
        point[2],
        point[0]
    ) / (2.0 * Math.PI);

    var v = 0.5 - Math.asin(
        Math.max(-1.0, Math.min(1.0, point[1]))
    ) / Math.PI;

    return [u, v];
}

function triangle(a, b, c) {
    var vertices = [a, b, c];
    var texCoords = [
        getTexCoord(a),
        getTexCoord(b),
        getTexCoord(c)
    ];

    var minU = Math.min(
        texCoords[0][0],
        texCoords[1][0],
        texCoords[2][0]
    );

    var maxU = Math.max(
        texCoords[0][0],
        texCoords[1][0],
        texCoords[2][0]
    );

    if (maxU - minU > 0.5) {
        for (var i = 0; i < 3; i++) {
            if (texCoords[i][0] < 0.5) {
                texCoords[i][0] += 1.0;
            }
        }
    }
    for (var i = 0; i < 3; i++) {
        var p = vertices[i];
        var uv = texCoords[i];
        var height = getHeight(uv[0], uv[1]);
        var radius = 1.0 + height;
        pointsArray.push(
            p[0] * radius,
            p[1] * radius,
            p[2] * radius,
            1.0
        );
        normalsArray.push(
            p[0],
            p[1],
            p[2],
            0.0
        );

        texCoordsArray.push(
            uv[0],
            uv[1]
        );
    }
    index += 3;
}

function divideTriangle(a, b, c, count) {
    if (count > 0) {
        var ab = normalizeVector([
            (a[0] + b[0]) / 2,
            (a[1] + b[1]) / 2,
            (a[2] + b[2]) / 2
        ]);

        var ac = normalizeVector([
            (a[0] + c[0]) / 2,
            (a[1] + c[1]) / 2,
            (a[2] + c[2]) / 2
        ]);

        var bc = normalizeVector([
            (b[0] + c[0]) / 2,
            (b[1] + c[1]) / 2,
            (b[2] + c[2]) / 2
        ]);
        divideTriangle(a, ab, ac, count - 1);
        divideTriangle(ab, b, bc, count - 1);
        divideTriangle(bc, c, ac, count - 1);
        divideTriangle(ab, bc, ac, count - 1);
    } else {
        triangle(a, b, c);
    }
}

function tetrahedron(a, b, c, d, n) {
    divideTriangle(a, b, c, n);
    divideTriangle(d, c, b, n);
    divideTriangle(a, d, b, n);
    divideTriangle(a, c, d, n);
}

function createEarth() {
    pointsArray = [];
    normalsArray = [];
    texCoordsArray = [];

    index = 0;

    tetrahedron(
        va,
        vb,
        vc,
        vd,
        numTimesToSubdivide
    );
}

function createShader(type, source) {
    var shader = gl.createShader(type);

    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
}

function initShaders() {
    var vertexSource = document.getElementById(
        "vertex-shader"
    ).textContent;

    var fragmentSource = document.getElementById(
        "fragment-shader"
    ).textContent;

    var vertexShader = createShader(
        gl.VERTEX_SHADER,
        vertexSource
    );

    var fragmentShader = createShader(
        gl.FRAGMENT_SHADER,
        fragmentSource
    );

    program = gl.createProgram();

    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);

    gl.linkProgram(program);

    gl.useProgram(program);
}

function multiplyMatrix(a, b) {
    var result = new Float32Array(16);
    for (var column = 0; column < 4; column++) {
        for (var row = 0; row < 4; row++) {
            result[column * 4 + row] =
                a[row] * b[column * 4] +
                a[4 + row] * b[column * 4 + 1] +
                a[8 + row] * b[column * 4 + 2] +
                a[12 + row] * b[column * 4 + 3];
        }
    }
    return result;
}

function rotateY(angle) {
    var c = Math.cos(angle);
    var s = Math.sin(angle);
    return new Float32Array([
        c, 0, -s, 0,
        0, 1, 0, 0,
        s, 0, c, 0,
        0, 0, 0, 1
    ]);
}

function translateZ(distance) {
    return new Float32Array([
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, distance, 1
    ]);
}

function perspective(fovy, aspect, near, far) {
    var f = 1.0 / Math.tan(fovy / 2.0);
    var d = 1.0 / (near - far);
    return new Float32Array([
        f / aspect, 0, 0, 0,
        0, f, 0, 0,
        0, 0, (near + far) * d, -1,
        0, 0, 2 * near * far * d, 0
    ]);
}

function normalMatrixFromRotation(matrix) {
    return new Float32Array([
        matrix[0], matrix[1], matrix[2],
        matrix[4], matrix[5], matrix[6],
        matrix[8], matrix[9], matrix[10]
    ]);
}

function createBuffer(data, attributeName, size) {
    var buffer = gl.createBuffer();

    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);

    gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array(data),
        gl.STATIC_DRAW
    );

    var location = gl.getAttribLocation(
        program,
        attributeName
    );

    gl.vertexAttribPointer(
        location,
        size,
        gl.FLOAT,
        false,
        0,
        0
    );
    gl.enableVertexAttribArray(location);
}

function configureTexture(image) {
    var texture = gl.createTexture();

    gl.bindTexture(gl.TEXTURE_2D, texture);

    var textureCanvas = document.createElement("canvas");

    textureCanvas.width = 4096;
    textureCanvas.height = 2048;

    var context = textureCanvas.getContext("2d");

    context.drawImage(
        image,
        0,
        0,
        textureCanvas.width,
        textureCanvas.height
    );

    gl.pixelStorei(
        gl.UNPACK_FLIP_Y_WEBGL,
        true
    );

    gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        textureCanvas
    );

    gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_MIN_FILTER,
        gl.LINEAR
    );

    gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_MAG_FILTER,
        gl.LINEAR
    );

    gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_WRAP_S,
        gl.REPEAT
    );

    gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_WRAP_T,
        gl.CLAMP_TO_EDGE
    );

    gl.activeTexture(gl.TEXTURE0);

    gl.bindTexture(gl.TEXTURE_2D, texture);

    var textureLocation = gl.getUniformLocation(
        program,
        "earthTexture"
    );

    gl.uniform1i(textureLocation, 0);
    return texture;
}

function loadEarthTexture() {
    return new Promise(function(resolve, reject) {
        var image = new Image();

        image.onload = function() {

            earthTexture = configureTexture(image);
            earthTextureReady = true;

            resolve();
        };
        image.src = "images/earth-texture.jpg";
    });
}

function updateLight() {

    var x = Math.cos(lightAngle);
    var y = 0.2;
    var z = -Math.cos(lightAngle);

    var light = normalizeVector([x, y, z]);

    var location = gl.getUniformLocation(
        program,
        "lightDirection"
    );

    gl.uniform3fv(
        location,
        new Float32Array(light)
    );

}

function render() {

    gl.clear(
        gl.COLOR_BUFFER_BIT |
        gl.DEPTH_BUFFER_BIT
    );

    if (isRotating) {
        theta += rotationSpeed;
    }

    var modelMatrix = rotateY(theta);

    var viewMatrix = translateZ(-3.2);

    var modelViewMatrix = multiplyMatrix(
        viewMatrix,
        modelMatrix
    );

    var projectionMatrix = perspective(
        Math.PI / 4,
        canvas.width / canvas.height,
        0.1,
        100.0
    );

    var normalMatrix = normalMatrixFromRotation(
        modelMatrix
    );

    gl.uniformMatrix4fv(
        modelViewMatrixLoc,
        false,
        modelViewMatrix
    );

    gl.uniformMatrix4fv(
        projectionMatrixLoc,
        false,
        projectionMatrix
    );

    gl.uniformMatrix3fv(
        normalMatrixLoc,
        false,
        normalMatrix
    );

    updateLight();

    gl.activeTexture(gl.TEXTURE0);

    gl.bindTexture(
        gl.TEXTURE_2D,
        earthTexture
    );

    gl.drawArrays(
        gl.TRIANGLES,
        0,
        index
    );
    requestAnimationFrame(render);
}

function startEarth() {
    if (!elevationReady || !earthTextureReady) {
        return;
    }

    if (earthStarted) {
        return;
    }

    earthStarted = true;

    createEarth();

    createBuffer(
        pointsArray,
        "vPosition",
        4
    );

    createBuffer(
        normalsArray,
        "vNormal",
        4
    );

    createBuffer(
        texCoordsArray,
        "vTexCoord",
        2
    );

    gl.uniform4fv(
        gl.getUniformLocation(program, "ambientProduct"),
        new Float32Array(ambientProduct)
    );

    gl.uniform4fv(
        gl.getUniformLocation(program, "diffuseProduct"),
        new Float32Array(diffuseProduct)
    );

    gl.uniform4fv(
        gl.getUniformLocation(program, "specularProduct"),
        new Float32Array(specularProduct)
    );

    gl.uniform1f(
        gl.getUniformLocation(program, "shininess"),
        materialShininess
    );

    gl.activeTexture(gl.TEXTURE0);

    gl.bindTexture(
        gl.TEXTURE_2D,
        earthTexture
    );
    render();
}

function setButtons() {

    document.getElementById("pauseButton").onclick = function() {

        isRotating = !isRotating;

        this.textContent = isRotating
            ? "회전 정지"
            : "회전 시작";
    };

    document.getElementById("slowButton").onclick = function() {
        rotationSpeed = Math.max(
            0.0005,
            rotationSpeed - 0.001
        );
    };

    document.getElementById("fastButton").onclick = function() {
        rotationSpeed = Math.min(
            0.02,
            rotationSpeed + 0.001
        );
    };

    document.getElementById("lightLeftButton").onclick = function() {
        lightAngle -= 0.2;
    };

    document.getElementById("lightRightButton").onclick = function() {
        lightAngle += 0.2;
    };
}

window.onload = async function init() {
    canvas = document.getElementById("gl-canvas");
    gl = canvas.getContext("webgl");
    if (!gl) {
        return;
    }

    gl.viewport(
        0,
        0,
        canvas.width,
        canvas.height
    );

    gl.clearColor(
        0.02,
        0.04,
        0.08,
        1.0
    );

    gl.enable(gl.DEPTH_TEST);

    try {

        initShaders();

        modelViewMatrixLoc = gl.getUniformLocation(
            program,
            "modelViewMatrix"
        );

        projectionMatrixLoc = gl.getUniformLocation(
            program,
            "projectionMatrix"
        );

        normalMatrixLoc = gl.getUniformLocation(
            program,
            "normalMatrix"
        );

        setButtons();

        await Promise.all([
            loadEarthTexture(),
            loadElevationData()
        ]);

        startEarth();

    } catch (error) {
        console.error(error);
    }
};
